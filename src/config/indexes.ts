import { getDb } from './database.js';

/**
 * Creates the indexes the marketplace relies on for integrity and query speed.
 * Idempotent: safe to call on every boot.
 */
export async function ensureIndexes(): Promise<void> {
  const db = getDb();

  await Promise.all([
    db.collection('categories').createIndex({ slug: 1 }, { unique: true }),
    db.collection('categories').createIndex({ isActive: 1, name: 1 }),

    db.collection('listings').createIndex({ status: 1, isDeleted: 1, categoryId: 1 }),
    db.collection('listings').createIndex({ sellerId: 1, createdAt: -1 }),
    db.collection('listings').createIndex({ price: 1 }),
    db.collection('listings').createIndex({ views: -1 }),
    db.collection('listings').createIndex({ isFeatured: 1, status: 1 }),
    db.collection('listings').createIndex({ reservedUntil: 1 }),

    db.collection('orders').createIndex({ buyerId: 1, createdAt: -1 }),
    db.collection('orders').createIndex({ sellerId: 1, createdAt: -1 }),
    db.collection('orders').createIndex({ listingId: 1 }),
    db.collection('orders').createIndex({ status: 1, paymentStatus: 1 }),
    db.collection('orders').createIndex({ createdAt: -1 }),

    db.collection('payments').createIndex({ transactionId: 1 }, { unique: true }),
    db.collection('payments').createIndex({ orderId: 1, createdAt: -1 }),
    // At most one successful payment may ever exist for an order.
    db.collection('payments').createIndex(
      { orderId: 1 },
      {
        unique: true,
        partialFilterExpression: { status: 'paid' },
        name: 'one_paid_payment_per_order',
      },
    ),

    db.collection('reviews').createIndex({ orderId: 1 }, { unique: true }),
    db.collection('reviews').createIndex({ sellerId: 1, createdAt: -1 }),
    db.collection('reviews').createIndex({ listingId: 1 }),

    // A user can only have one open seller application at a time.
    db.collection('sellerApplications').createIndex(
      { userId: 1 },
      {
        unique: true,
        partialFilterExpression: { status: 'pending' },
        name: 'one_pending_application_per_user',
      },
    ),
    db.collection('sellerApplications').createIndex({ status: 1, createdAt: -1 }),

    db.collection('notifications').createIndex({ userId: 1, createdAt: -1 }),
    db.collection('notifications').createIndex({ userId: 1, isRead: 1 }),

    db.collection('contactMessages').createIndex({ createdAt: -1 }),
  ]);
}
