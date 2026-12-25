import { Router } from 'express';
import { Filter } from 'mongodb';
import { z } from 'zod';
import { COLLECTIONS, collection } from '../../config/database.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import type { ListingDoc, OrderDoc, PaymentDoc } from '../../types.js';
import {
  ApiError,
  asyncHandler,
  escapeRegex,
  isValidId,
  paginationMeta,
  parsePagination,
} from '../../utils/http.js';
import { notifyUser } from '../notifications/notifications.service.js';
import {
  isReserved,
  listingsCollection,
  loadEnrichment,
  serializeListing,
} from './listings.helpers.js';

const router = Router();
router.use(authenticate, requireRole('admin'));

const adminQuerySchema = z.object({
  q: z.string().trim().max(100).optional().default(''),
  status: z.enum(['all', 'pending', 'active', 'sold', 'rejected', 'deleted']).optional().default('all'),
  category: z.string().trim().max(80).optional().default(''),
  featured: z.enum(['true', 'false']).optional(),
  sort: z.enum(['newest', 'oldest', 'price_asc', 'price_desc', 'popular']).optional().default('newest'),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

const rejectSchema = z.object({
  reason: z.string().trim().min(5, 'Give the seller a clear reason').max(500),
});

const featureSchema = z.object({ isFeatured: z.boolean() });

const SORTS: Record<string, Record<string, 1 | -1>> = {
  newest: { createdAt: -1 },
  oldest: { createdAt: 1 },
  price_asc: { price: 1 },
  price_desc: { price: -1 },
  popular: { views: -1 },
};

async function findListing(id: string) {
  if (!isValidId(id)) throw new ApiError(404, 'Listing not found.');
  const listing = await listingsCollection().findOne({ _id: id });
  if (!listing) throw new ApiError(404, 'Listing not found.');
  return listing;
}

router.get(
  '/',
  validateQuery(adminQuerySchema),
  asyncHandler(async (req, res) => {
    const query = req.validatedQuery as z.infer<typeof adminQuerySchema>;
    const { page, limit, skip } = parsePagination(query, 10, 50);
    const and: Filter<ListingDoc>[] = [];

    if (query.status === 'deleted') {
      and.push({ isDeleted: true });
    } else {
      and.push({ isDeleted: { $ne: true } });
      if (query.status !== 'all') and.push({ status: query.status as ListingDoc['status'] });
    }

    if (query.q) {
      const regex = new RegExp(escapeRegex(query.q), 'i');
      and.push({ $or: [{ title: regex }, { description: regex }, { location: regex }] });
    }
    if (query.category) and.push({ categoryId: query.category });
    if (query.featured === 'true') and.push({ isFeatured: true });
    if (query.featured === 'false') and.push({ isFeatured: { $ne: true } });

    const filter: Filter<ListingDoc> = and.length ? { $and: and } : {};
    const [items, total] = await Promise.all([
      listingsCollection()
        .find(filter)
        .sort(SORTS[query.sort] ?? SORTS.newest)
        .skip(skip)
        .limit(limit)
        .toArray(),
      listingsCollection().countDocuments(filter),
    ]);

    const ctx = await loadEnrichment(items);
    res.json({
      success: true,
      data: {
        items: items.map((listing) =>
          serializeListing(listing, ctx, {
            admin: true,
            includeReservationDetails: true,
          }),
        ),
        pagination: paginationMeta(total, page, limit),
      },
    });
  }),
);

router.patch(
  '/:id/approve',
  asyncHandler(async (req, res) => {
    const listing = await findListing(String(req.params.id));
    if (listing.isDeleted) throw new ApiError(409, 'Deleted listings cannot be approved.');
    if (listing.status === 'sold') throw new ApiError(409, 'Sold listings cannot be re-approved.');
    if (listing.status === 'active') throw new ApiError(409, 'This listing is already active.');
    if (isReserved(listing)) throw new ApiError(409, 'A checkout is in progress for this listing.');

    await listingsCollection().updateOne(
      { _id: listing._id },
      { $set: { status: 'active', rejectionReason: '', updatedAt: new Date() } },
    );

    await notifyUser(listing.sellerId, {
      type: 'listing.approved',
      title: 'Your listing is live',
      message: `"${listing.title}" has been approved and is now visible on Bechedaw.com.`,
      link: `/listings/${listing._id}`,
    });

    const updated = (await listingsCollection().findOne({ _id: listing._id }))!;
    const ctx = await loadEnrichment([updated]);
    res.json({
      success: true,
      message: 'Listing approved and published.',
      data: serializeListing(updated, ctx, { admin: true }),
    });
  }),
);

router.patch(
  '/:id/reject',
  validateBody(rejectSchema),
  asyncHandler(async (req, res) => {
    const listing = await findListing(String(req.params.id));
    if (listing.isDeleted) throw new ApiError(409, 'Deleted listings cannot be rejected.');
    if (listing.status === 'sold') throw new ApiError(409, 'Sold listings cannot be rejected.');
    if (isReserved(listing)) throw new ApiError(409, 'A checkout is in progress for this listing.');

    const { reason } = req.body as z.infer<typeof rejectSchema>;
    await listingsCollection().updateOne(
      { _id: listing._id },
      {
        $set: {
          status: 'rejected',
          rejectionReason: reason,
          isFeatured: false,
          updatedAt: new Date(),
        },
      },
    );

    await notifyUser(listing.sellerId, {
      type: 'listing.rejected',
      title: 'Your listing needs changes',
      message: `"${listing.title}" was not approved. Reason: ${reason}`,
      link: '/dashboard/seller/listings',
    });

    const updated = (await listingsCollection().findOne({ _id: listing._id }))!;
    const ctx = await loadEnrichment([updated]);
    res.json({
      success: true,
      message: 'Listing rejected and seller notified.',
      data: serializeListing(updated, ctx, { admin: true }),
    });
  }),
);

router.patch(
  '/:id/feature',
  validateBody(featureSchema),
  asyncHandler(async (req, res) => {
    const listing = await findListing(String(req.params.id));
    const { isFeatured } = req.body as z.infer<typeof featureSchema>;

    if (isFeatured && listing.status !== 'active') {
      throw new ApiError(409, 'Only active listings can be featured on the homepage.');
    }
    if (listing.isDeleted) throw new ApiError(409, 'Deleted listings cannot be featured.');

    await listingsCollection().updateOne(
      { _id: listing._id },
      { $set: { isFeatured, updatedAt: new Date() } },
    );

    const updated = (await listingsCollection().findOne({ _id: listing._id }))!;
    const ctx = await loadEnrichment([updated]);
    res.json({
      success: true,
      message: isFeatured ? 'Listing featured on the homepage.' : 'Listing removed from featured.',
      data: serializeListing(updated, ctx, { admin: true }),
    });
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const listing = await findListing(String(req.params.id));
    if (listing.isDeleted) throw new ApiError(409, 'Listing is already removed.');

    const now = new Date();
    await listingsCollection().updateOne(
      { _id: listing._id },
      {
        $set: {
          isDeleted: true,
          isFeatured: false,
          reservedByOrderId: null,
          reservedUntil: null,
          updatedAt: now,
        },
      },
    );

    // Cancel any open unpaid checkout holding this listing. Paid history is untouched.
    const openOrderIds = await unpaidPendingOrderIds(listing._id);
    if (openOrderIds.length) {
      await collection<OrderDoc>(COLLECTIONS.orders).updateMany(
        { _id: { $in: openOrderIds } },
        {
          $set: {
            status: 'cancelled',
            paymentStatus: 'failed',
            cancelledAt: now,
            updatedAt: now,
          },
        },
      );
      await collection<PaymentDoc>(COLLECTIONS.payments).updateMany(
        { orderId: { $in: openOrderIds }, status: 'pending' },
        { $set: { status: 'failed', updatedAt: now } },
      );
    }

    await notifyUser(listing.sellerId, {
      type: 'listing.removed',
      title: 'Listing removed by admin',
      message: `"${listing.title}" was removed from Bechedaw.com because it did not meet our marketplace guidelines.`,
      link: '/dashboard/seller/listings',
    });

    res.json({
      success: true,
      message: 'Listing removed from the marketplace. Existing order records are preserved.',
    });
  }),
);

async function unpaidPendingOrderIds(listingId: string): Promise<string[]> {
  const docs = await collection<OrderDoc>(COLLECTIONS.orders)
    .find({ listingId, paymentStatus: 'unpaid', status: 'pending' })
    .project({ _id: 1 })
    .toArray();
  return docs.map((doc) => String(doc._id));
}

export default router;
