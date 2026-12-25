import { Filter } from 'mongodb';
import { COLLECTIONS, collection } from '../../config/database.js';
import { env } from '../../config/env.js';
import type { OrderDoc, PaymentDoc, ReviewDoc } from '../../types.js';
import { findUsersByIds, getUserId } from '../users/user.repository.js';
import { listingsCollection } from '../listings/listings.helpers.js';
import { notifyUser } from '../notifications/notifications.service.js';

export const RESERVATION_MINUTES = 20;

export function ordersCollection() {
  return collection<OrderDoc>(COLLECTIONS.orders);
}

export function paymentsCollection() {
  return collection<PaymentDoc>(COLLECTIONS.payments);
}

export function reviewsCollection() {
  return collection<ReviewDoc>(COLLECTIONS.reviews);
}

export function reservationExpiry(from = new Date()): Date {
  return new Date(from.getTime() + RESERVATION_MINUTES * 60 * 1000);
}

/** Releases a listing reservation only if it is still held by the given order. */
export async function releaseReservation(listingId: string, orderId: string): Promise<void> {
  await listingsCollection().updateOne(
    { _id: listingId, reservedByOrderId: orderId },
    { $set: { reservedByOrderId: null, reservedUntil: null, updatedAt: new Date() } },
  );
}

/**
 * Cancels an unpaid pending order, fails its open payment attempts and releases
 * the listing reservation. Safe to call more than once.
 */
export async function cancelUnpaidOrder(order: OrderDoc): Promise<boolean> {
  const now = new Date();
  const result = await ordersCollection().updateOne(
    { _id: order._id, status: 'pending', paymentStatus: 'unpaid' },
    { $set: { status: 'cancelled', paymentStatus: 'failed', cancelledAt: now, updatedAt: now } },
  );
  if (!result.modifiedCount) return false;

  await paymentsCollection().updateMany(
    { orderId: order._id, status: 'pending' },
    { $set: { status: 'failed', updatedAt: now } },
  );
  await releaseReservation(order.listingId, order._id);
  return true;
}

/** Lazily expires abandoned checkouts. A new checkout can already override an expired reservation. */
export async function expireStaleOrders(buyerId?: string): Promise<void> {
  const now = new Date();
  const filter: Filter<OrderDoc> = {
    status: 'pending',
    paymentStatus: 'unpaid',
    reservedUntil: { $lt: now },
    ...(buyerId ? { buyerId } : {}),
  };
  const stale = await ordersCollection().find(filter).limit(100).toArray();
  for (const order of stale) {
    await cancelUnpaidOrder(order);
  }
}

/** Open (not expired) unpaid orders for a buyer, used to stop reservation abuse. */
export async function countOpenOrders(buyerId: string): Promise<number> {
  await expireStaleOrders(buyerId);
  return ordersCollection().countDocuments({
    buyerId,
    status: 'pending',
    paymentStatus: 'unpaid',
    reservedUntil: { $gt: new Date() },
  });
}

export interface EnrichedOrder extends Record<string, unknown> {
  id: string;
}

export function serializeOrderBase(order: OrderDoc) {
  return {
    id: order._id,
    buyerId: order.buyerId,
    sellerId: order.sellerId,
    listingId: order.listingId,
    amount: order.amount,
    currency: order.currency || env.STRIPE_CURRENCY.toUpperCase(),
    status: order.status,
    paymentStatus: order.paymentStatus,
    shippingAddress: order.shippingAddress,
    listingSnapshot: order.listingSnapshot,
    buyerSnapshot: order.buyerSnapshot,
    sellerSnapshot: order.sellerSnapshot,
    reservedUntil: order.reservedUntil ?? null,
    paidAt: order.paidAt ?? null,
    shippedAt: order.shippedAt ?? null,
    deliveredAt: order.deliveredAt ?? null,
    cancelledAt: order.cancelledAt ?? null,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

export async function serializeOrders(orders: OrderDoc[]) {
  const userIds = orders.flatMap((order) => [order.buyerId, order.sellerId]);
  const [users, reviews] = await Promise.all([
    findUsersByIds(userIds),
    orders.length
      ? reviewsCollection()
          .find({ orderId: { $in: orders.map((order) => order._id) } })
          .project({ orderId: 1, rating: 1, comment: 1, _id: 1 })
          .toArray()
      : Promise.resolve([]),
  ]);

  const reviewByOrder = new Map(reviews.map((review) => [review.orderId, review]));
  const now = new Date();

  return orders.map((order) => {
    const base = serializeOrderBase(order);
    const buyer = users.get(order.buyerId);
    const seller = users.get(order.sellerId);
    const review = reviewByOrder.get(order._id);
    const reserved =
      order.status === 'pending' &&
      order.paymentStatus === 'unpaid' &&
      Boolean(order.reservedUntil && new Date(order.reservedUntil) > now);

    return {
      ...base,
      isReservationActive: reserved,
      buyer: {
        id: order.buyerId,
        name: buyer?.name ?? order.buyerSnapshot?.name ?? 'Buyer',
        email: buyer?.email ?? order.buyerSnapshot?.email ?? '',
        image: buyer?.image ?? null,
      },
      seller: {
        id: order.sellerId,
        name: seller?.name ?? order.sellerSnapshot?.name ?? 'Seller',
        businessName: seller?.businessName ?? order.sellerSnapshot?.businessName ?? '',
        image: seller?.image ?? null,
      },
      review: review
        ? { id: review._id, rating: review.rating, comment: review.comment }
        : null,
      canReview: order.status === 'delivered' && !review,
    };
  });
}

export async function serializeOrder(order: OrderDoc) {
  const [dto] = await serializeOrders([order]);
  return dto;
}

/** Convenience helper for tests/scripts: attach the current seller/buyer fields to raw docs. */
export function orderUserId(user: { id?: string; _id?: unknown } | null): string {
  return getUserId(user);
}
