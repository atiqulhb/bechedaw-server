import { Router } from 'express';
import { Filter } from 'mongodb';
import { z } from 'zod';
import { COLLECTIONS, collection } from '../../config/database.js';
import { optionalAuth } from '../../middleware/auth.js';
import { validateQuery } from '../../middleware/validate.js';
import type { ListingDoc } from '../../types.js';
import {
  ApiError,
  asyncHandler,
  escapeRegex,
  isValidId,
  paginationMeta,
  parsePagination,
} from '../../utils/http.js';
import { categoriesCollection } from '../categories/categories.routes.js';
import { findUserById, getUserId, usersCollection } from '../users/user.repository.js';
import {
  listingsCollection,
  loadEnrichment,
  publicListingFilter,
  serializeListing,
  serializeListings,
} from './listings.helpers.js';

const SORTS: Record<string, Record<string, 1 | -1>> = {
  newest: { createdAt: -1 },
  price_asc: { price: 1, createdAt: -1 },
  price_desc: { price: -1, createdAt: -1 },
  popular: { views: -1, createdAt: -1 },
};

const browseQuerySchema = z.object({
  q: z.string().trim().max(100).optional().default(''),
  category: z.string().trim().max(80).optional().default(''),
  condition: z.enum(['new', 'like-new', 'used', 'refurbished', '']).optional().default(''),
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
  location: z.string().trim().max(80).optional().default(''),
  sort: z.enum(['newest', 'price_asc', 'price_desc', 'popular']).optional().default('newest'),
  featured: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(48).optional().default(12),
});

export const publicListingsRouter = Router();

publicListingsRouter.get(
  '/',
  validateQuery(browseQuerySchema),
  asyncHandler(async (req, res) => {
    const query = req.validatedQuery as z.infer<typeof browseQuerySchema>;
    const { page, limit, skip } = parsePagination(query, 12);
    if (query.minPrice !== undefined && query.maxPrice !== undefined && query.minPrice > query.maxPrice) {
      throw new ApiError(400, 'Minimum price cannot be greater than maximum price.');
    }

    const and: Filter<ListingDoc>[] = [await publicListingFilter()];

    if (query.q) {
      const regex = new RegExp(escapeRegex(query.q), 'i');
      and.push({ $or: [{ title: regex }, { description: regex }, { location: regex }] });
    }

    if (query.category) {
      const category = await categoriesCollection().findOne({
        $or: [{ slug: query.category.toLowerCase() }, { _id: query.category }],
        isActive: true,
      });
      if (!category) {
        res.json({
          success: true,
          data: { items: [], pagination: paginationMeta(0, page, limit) },
        });
        return;
      }
      and.push({ categoryId: category._id });
    }

    if (query.condition) and.push({ condition: query.condition });
    if (query.location) and.push({ location: new RegExp(escapeRegex(query.location), 'i') });
    if (query.featured === 'true') and.push({ isFeatured: true });

    if (query.minPrice !== undefined || query.maxPrice !== undefined) {
      const price: Record<string, number> = {};
      if (query.minPrice !== undefined) price.$gte = query.minPrice;
      if (query.maxPrice !== undefined) price.$lte = query.maxPrice;
      and.push({ price });
    }

    const filter: Filter<ListingDoc> = { $and: and };
    const sort = SORTS[query.sort] ?? SORTS.newest;

    const [items, total] = await Promise.all([
      listingsCollection().find(filter).sort(sort).skip(skip).limit(limit).toArray(),
      listingsCollection().countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: {
        items: await serializeListings(items),
        pagination: paginationMeta(total, page, limit),
      },
    });
  }),
);

publicListingsRouter.get(
  '/featured',
  asyncHandler(async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 8, 1), 12);
    const filter: Filter<ListingDoc> = {
      $and: [await publicListingFilter(), { isFeatured: true }],
    };
    const items = await listingsCollection()
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
    res.json({ success: true, data: await serializeListings(items) });
  }),
);

publicListingsRouter.get(
  '/:id',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!isValidId(id)) throw new ApiError(404, 'Listing not found.');

    const listing = await listingsCollection().findOne({ _id: id, isDeleted: { $ne: true } });
    if (!listing) throw new ApiError(404, 'Listing not found.');

    const isOwner = req.user ? getUserId(req.user) === listing.sellerId : false;
    const isAdmin = req.user?.role === 'admin';
    const canPreviewNonPublic = isOwner || isAdmin;

    if (listing.status !== 'active' && listing.status !== 'sold' && !canPreviewNonPublic) {
      throw new ApiError(404, 'Listing not found.');
    }

    if (listing.sellerId && !canPreviewNonPublic) {
      const seller = await findUserById(listing.sellerId);
      if (!seller || seller.isBanned) throw new ApiError(404, 'Listing not found.');
    }

    // Count a view once for public visitors and never for the seller/admin previewing it.
    if (listing.status === 'active' && !canPreviewNonPublic) {
      await listingsCollection().updateOne({ _id: id }, { $inc: { views: 1 } });
      listing.views = (listing.views ?? 0) + 1;
    }

    const ctx = await loadEnrichment([listing]);

    if (listing.status === 'sold') {
      // Allow the public to see sold listings, but only expose the seller if not banned.
      const seller = ctx.users?.get(listing.sellerId);
      if (seller?.isBanned && !canPreviewNonPublic) {
        ctx.users?.delete(listing.sellerId);
      }
    }

    const reviewStats = await collection(COLLECTIONS.reviews)
      .aggregate([
        { $match: { sellerId: listing.sellerId } },
        { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
      ])
      .toArray();

    const relatedFilter: Filter<ListingDoc> = {
      $and: [
        await publicListingFilter(),
        { categoryId: listing.categoryId, _id: { $ne: listing._id } },
      ],
    };
    const relatedDocs = await listingsCollection()
      .find(relatedFilter)
      .sort({ createdAt: -1 })
      .limit(4)
      .toArray();

    const data = {
      ...serializeListing(listing, ctx, { admin: isAdmin, includeReservationDetails: isOwner || isAdmin }),
      sellerRating: {
        average: reviewStats[0] ? Math.round(reviewStats[0].average * 10) / 10 : 0,
        count: reviewStats[0]?.count ?? 0,
      },
      related: await serializeListings(relatedDocs),
    };

    res.json({ success: true, data });
  }),
);
