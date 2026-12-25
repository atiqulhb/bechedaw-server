import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireApprovedSeller } from '../../middleware/auth.js';
import { notifyAdmins } from '../notifications/notifications.service.js';
import type { ListingCondition, ListingDoc } from '../../types.js';
import { ApiError, asyncHandler, isValidId, newId } from '../../utils/http.js';
import { categoriesCollection } from '../categories/categories.routes.js';
import { getUserId } from '../users/user.repository.js';
import {
  isReserved,
  listingsCollection,
  loadEnrichment,
  serializeListing,
} from './listings.helpers.js';

const imageSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(
    (value) => /^https?:\/\//i.test(value) || value.startsWith('/'),
    'Each image must be an http(s) URL or a site-relative path',
  );

const listingBodySchema = z.object({
  title: z.string().trim().min(5, 'Title must be at least 5 characters').max(120),
  description: z.string().trim().min(20, 'Description must be at least 20 characters').max(4000),
  images: z
    .array(imageSchema)
    .min(1, 'Add at least one image')
    .max(6, 'You can add up to 6 images'),
  price: z.coerce
    .number()
    .int('Price must be a whole number of BDT')
    .min(1, 'Price must be at least ৳1')
    .max(10000000, 'Price cannot exceed ৳1,00,00,000'),
  categoryId: z.string().trim().min(1, 'Choose a category'),
  condition: z.enum(['new', 'like-new', 'used', 'refurbished']),
  location: z.string().trim().min(2, 'Location is required').max(80),
});

const router = Router();
router.use(authenticate, requireApprovedSeller);

async function assertCategory(categoryId: string) {
  const category = await categoriesCollection().findOne({ _id: categoryId, isActive: true });
  if (!category) throw new ApiError(400, 'Selected category does not exist or is inactive.');
  return category;
}

async function findOwnedListing(id: string, sellerId: string) {
  if (!isValidId(id)) throw new ApiError(404, 'Listing not found.');
  const listing = await listingsCollection().findOne({ _id: id, isDeleted: { $ne: true } });
  if (!listing) throw new ApiError(404, 'Listing not found.');
  if (listing.sellerId !== sellerId) {
    throw new ApiError(403, 'You can only manage your own listings.');
  }
  return listing;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const sellerId = req.auth!.userId;
    const listings = await listingsCollection()
      .find({ sellerId, isDeleted: { $ne: true } })
      .sort({ createdAt: -1 })
      .toArray();

    const ctx = await loadEnrichment(listings);
    const items = listings.map((listing) =>
      serializeListing(listing, ctx, { includeReservationDetails: true }),
    );
    res.json({ success: true, data: items });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const listing = await findOwnedListing(String(req.params.id), req.auth!.userId);
    const ctx = await loadEnrichment([listing]);
    res.json({
      success: true,
      data: serializeListing(listing, ctx, { includeReservationDetails: true }),
    });
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = listingBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(
        400,
        'Please check the highlighted fields.',
        parsed.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
      );
    }
    const body = parsed.data;
    await assertCategory(body.categoryId);

    const sellerId = req.auth!.userId;
    const now = new Date();
    const listing: ListingDoc = {
      _id: newId(),
      title: body.title,
      description: body.description,
      images: body.images,
      price: body.price,
      categoryId: body.categoryId,
      condition: body.condition as ListingCondition,
      location: body.location,
      sellerId,
      status: 'pending',
      isFeatured: false,
      views: 0,
      isDeleted: false,
      reservedByOrderId: null,
      reservedUntil: null,
      createdAt: now,
      updatedAt: now,
    };

    await listingsCollection().insertOne(listing);
    await notifyAdmins({
      type: 'listing.pending',
      title: 'New listing awaiting review',
      message: `"${listing.title}" was submitted by ${req.user!.name}.`,
      link: '/dashboard/admin/listings',
    });

    const ctx = await loadEnrichment([listing]);
    res.status(201).json({
      success: true,
      message: 'Listing submitted for admin review.',
      data: serializeListing(listing, ctx, { includeReservationDetails: true }),
    });
  }),
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const listing = await findOwnedListing(String(req.params.id), req.auth!.userId);

    if (listing.status === 'sold') {
      throw new ApiError(409, 'Sold listings cannot be edited because a completed order references them.');
    }
    if (isReserved(listing)) {
      throw new ApiError(409, 'This listing has a checkout in progress. Try again after the reservation expires.');
    }

    const parsed = listingBodySchema.partial().safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(
        400,
        'Please check the highlighted fields.',
        parsed.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
      );
    }
    const body = parsed.data;
    if (body.categoryId) await assertCategory(body.categoryId);

    const update: Partial<ListingDoc> = { ...body, updatedAt: new Date() };
    // Every substantive edit goes back through moderation; existing featured status is reset.
    update.status = 'pending';
    update.isFeatured = false;
    update.rejectionReason = '';
    delete (update as any).reservedByOrderId;
    delete (update as any).reservedUntil;

    await listingsCollection().updateOne({ _id: listing._id }, { $set: update });
    await notifyAdmins({
      type: 'listing.pending',
      title: 'Listing edited and awaiting review',
      message: `"${body.title ?? listing.title}" was updated by ${req.user!.name}.`,
      link: '/dashboard/admin/listings',
    });

    const updated = (await listingsCollection().findOne({ _id: listing._id }))!;
    const ctx = await loadEnrichment([updated]);
    res.json({
      success: true,
      message: 'Listing updated and sent back for admin review.',
      data: serializeListing(updated, ctx, { includeReservationDetails: true }),
    });
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const listing = await findOwnedListing(String(req.params.id), req.auth!.userId);

    if (isReserved(listing)) {
      throw new ApiError(409, 'This listing has a checkout in progress and cannot be deleted right now.');
    }

    // Soft delete keeps order history and snapshots intact.
    const result = await listingsCollection().updateOne({ _id: listing._id }, {
      $set: {
        isDeleted: true,
        isFeatured: false,
        reservedByOrderId: null,
        reservedUntil: null,
        updatedAt: new Date(),
      },
    });

    res.json({
      success: true,
      message:
        listing.status === 'sold'
          ? 'Listing removed from your dashboard. Existing order records are preserved.'
          : 'Listing deleted.',
      data: { id: listing._id, deletedAt: new Date(), modified: result.modifiedCount },
    });
  }),
);

export default router;
