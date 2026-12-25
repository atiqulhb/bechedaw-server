import { Filter } from 'mongodb';
import { COLLECTIONS, collection } from '../../config/database.js';
import type { CategoryDoc, ListingDoc } from '../../types.js';
import { sellerPublic } from '../../utils/http.js';
import { findUsersByIds, getUserId, usersCollection } from '../users/user.repository.js';
import { categoriesCollection } from '../categories/categories.routes.js';

export function listingsCollection() {
  return collection<ListingDoc>(COLLECTIONS.listings);
}

export async function getBannedSellerIds(): Promise<string[]> {
  const banned = await usersCollection().find({ isBanned: true }).toArray();
  return banned.map((user) => getUserId(user));
}

/** Listings that are publicly visible and not currently reserved by a checkout. */
export async function publicListingFilter(now = new Date()): Promise<Filter<ListingDoc>> {
  const bannedIds = await getBannedSellerIds();
  return {
    status: 'active',
    isDeleted: { $ne: true },
    ...(bannedIds.length ? { sellerId: { $nin: bannedIds } } : {}),
    $or: [
      { reservedUntil: { $exists: false } },
      { reservedUntil: null },
      { reservedUntil: { $lte: now } },
    ],
  };
}

export function isReserved(listing: Pick<ListingDoc, 'reservedUntil' | 'reservedByOrderId'>, now = new Date()) {
  return Boolean(
    listing.reservedByOrderId && listing.reservedUntil && new Date(listing.reservedUntil) > now,
  );
}

export interface ListingEnrichContext {
  categories?: Map<string, CategoryDoc>;
  users?: Awaited<ReturnType<typeof findUsersByIds>>;
}

export async function loadEnrichment(listings: ListingDoc[]): Promise<{
  categories: Map<string, CategoryDoc>;
  users: Map<string, any>;
}> {
  const categoryIds = [...new Set(listings.map((listing) => listing.categoryId).filter(Boolean))];
  const sellerIds = [...new Set(listings.map((listing) => listing.sellerId).filter(Boolean))];

  const [categories, users] = await Promise.all([
    categoryIds.length
      ? categoriesCollection().find({ _id: { $in: categoryIds } }).toArray()
      : Promise.resolve([]),
    findUsersByIds(sellerIds),
  ]);

  return {
    categories: new Map(categories.map((category) => [category._id, category])),
    users,
  };
}

export function serializeListing(
  listing: ListingDoc,
  ctx: ListingEnrichContext,
  options: { admin?: boolean; includeReservationDetails?: boolean } = {},
) {
  const category = ctx.categories?.get(listing.categoryId);
  const sellerDoc = ctx.users?.get(listing.sellerId);
  const reserved = isReserved(listing);

  const dto: Record<string, unknown> = {
    id: listing._id,
    title: listing.title,
    description: listing.description,
    images: listing.images,
    price: listing.price,
    categoryId: listing.categoryId,
    category: category
      ? { id: category._id, name: category.name, slug: category.slug }
      : null,
    condition: listing.condition,
    location: listing.location,
    sellerId: listing.sellerId,
    seller: sellerPublic(sellerDoc),
    status: listing.status,
    isFeatured: Boolean(listing.isFeatured),
    views: listing.views ?? 0,
    isReserved: reserved,
    isDeleted: Boolean(listing.isDeleted),
    createdAt: listing.createdAt,
    updatedAt: listing.updatedAt,
  };

  if (options.includeReservationDetails) {
    dto.reservedByOrderId = reserved ? listing.reservedByOrderId : null;
    dto.reservedUntil = reserved ? listing.reservedUntil : null;
  }

  if (options.admin) {
    dto.rejectionReason = listing.rejectionReason ?? '';
    dto.sellerEmail = sellerDoc?.email ?? '';
    dto.seller = sellerDoc
      ? {
          id: getUserId(sellerDoc),
          name: sellerDoc.name,
          email: sellerDoc.email,
          businessName: sellerDoc.businessName ?? '',
          image: sellerDoc.image ?? null,
        }
      : null;
  } else if (listing.rejectionReason) {
    dto.rejectionReason = listing.rejectionReason;
  }

  return dto;
}

export async function serializeListings(listings: ListingDoc[], admin = false) {
  const ctx = await loadEnrichment(listings);
  return listings.map((listing) => serializeListing(listing, ctx, { admin }));
}
