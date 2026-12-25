import { Router } from 'express';
import { authenticate, requireApprovedSeller, requireRole } from '../../middleware/auth.js';
import { COLLECTIONS, collection } from '../../config/database.js';
import { asyncHandler } from '../../utils/http.js';
import { listingsCollection } from '../listings/listings.helpers.js';
import { ordersCollection, reviewsCollection, serializeOrders } from '../orders/orders.helpers.js';
import { findUserById, getUserId, usersCollection } from '../users/user.repository.js';

export const dashboardRouter = Router();

function monthKeys(count: number): string[] {
  const keys: string[] = [];
  const now = new Date();
  for (let i = count - 1; i >= 0; i -= 1) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    keys.push(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return keys;
}

function startOfMonthsAgo(count: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (count - 1), 1));
}

function fillTrend(rows: Array<{ _id: string; [key: string]: any }>, count: number, fields: string[]) {
  const map = new Map(rows.map((row) => [String(row._id), row]));
  return monthKeys(count).map((month) => {
    const row = map.get(month);
    const entry: Record<string, any> = { month };
    for (const field of fields) entry[field] = row?.[field] ?? 0;
    return entry;
  });
}

/* ------------------------------- User dashboard ----------------------------- */
dashboardRouter.get(
  '/user',
  authenticate,
  requireRole('user', 'seller'),
  asyncHandler(async (req, res) => {
    const buyerId = req.auth!.userId;
    const months = 6;
    const since = startOfMonthsAgo(months);

    const [orderStatsRows, monthlyRows, wishlistCount, recentDocs, reviewDocs, user] = await Promise.all([
      ordersCollection()
        .aggregate([
          { $match: { buyerId } },
          {
            $group: {
              _id: null,
              totalOrders: { $sum: 1 },
              totalSpent: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] } },
              activeOrders: {
                $sum: { $cond: [{ $in: ['$status', ['pending', 'confirmed', 'shipped']] }, 1, 0] },
              },
              deliveredOrders: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
              refundedTotal: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'refunded'] }, '$amount', 0] } },
            },
          },
          { $project: { _id: 0 } },
        ])
        .toArray(),
      ordersCollection()
        .aggregate([
          { $match: { buyerId, createdAt: { $gte: since } } },
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: 'UTC' } },
              orderCount: { $sum: 1 },
              spent: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] } },
            },
          },
          { $sort: { _id: 1 } },
        ])
        .toArray(),
      findUserById(buyerId),
      ordersCollection().find({ buyerId }).sort({ createdAt: -1 }).limit(5).toArray(),
      reviewsCollection().find({ reviewerId: buyerId }).sort({ createdAt: -1 }).limit(3).toArray(),
      Promise.resolve(null),
    ]);

    const reviewOrders = reviewDocs.length
      ? await ordersCollection().find({ _id: { $in: reviewDocs.map((review) => review.orderId) } }).toArray()
      : [];
    const orderMap = new Map(reviewOrders.map((order) => [order._id, order]));
    void user;

    const stats = orderStatsRows[0] ?? {
      totalOrders: 0,
      totalSpent: 0,
      activeOrders: 0,
      deliveredOrders: 0,
      refundedTotal: 0,
    };

    res.json({
      success: true,
      data: {
        stats: {
          ...stats,
          wishlistCount: Array.isArray(wishlistCount?.wishlist) ? wishlistCount!.wishlist!.length : 0,
        },
        monthlySpending: fillTrend(monthlyRows as any[], months, ['spent', 'orderCount']),
        recentOrders: await serializeOrders(recentDocs),
        recentReviews: reviewDocs.map((review) => {
          const order = orderMap.get(review.orderId);
          return {
            id: review._id,
            orderId: review.orderId,
            rating: review.rating,
            comment: review.comment,
            createdAt: review.createdAt,
            listingTitle: order?.listingSnapshot.title ?? 'Listing unavailable',
            listingImage: order?.listingSnapshot.image ?? '',
          };
        }),
      },
    });
  }),
);

/* ------------------------------ Seller dashboard ---------------------------- */
dashboardRouter.get(
  '/seller',
  authenticate,
  requireApprovedSeller,
  asyncHandler(async (req, res) => {
    const sellerId = req.auth!.userId;
    const months = 6;
    const since = startOfMonthsAgo(months);

    const [listingStatusRows, orderStatsRows, monthlyRows, recentDocs] = await Promise.all([
      listingsCollection()
        .aggregate([
          { $match: { sellerId, isDeleted: { $ne: true } } },
          { $group: { _id: '$status', count: { $sum: 1 } } },
          { $project: { _id: 0, status: '$_id', count: 1 } },
          { $sort: { count: -1 } },
        ])
        .toArray(),
      ordersCollection()
        .aggregate([
          { $match: { sellerId } },
          {
            $group: {
              _id: null,
              totalOrders: { $sum: 1 },
              revenue: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] } },
              pendingShipments: {
                $sum: {
                  $cond: [{ $and: [{ $eq: ['$status', 'confirmed'] }, { $eq: ['$paymentStatus', 'paid'] }] }, 1, 0],
                },
              },
              deliveredOrders: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
            },
          },
          { $project: { _id: 0 } },
        ])
        .toArray(),
      ordersCollection()
        .aggregate([
          { $match: { sellerId, createdAt: { $gte: since } } },
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: 'UTC' } },
              orderCount: { $sum: 1 },
              revenue: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] } },
            },
          },
          { $sort: { _id: 1 } },
        ])
        .toArray(),
      ordersCollection().find({ sellerId }).sort({ createdAt: -1 }).limit(5).toArray(),
    ]);

    const listingStatus = { active: 0, pending: 0, sold: 0, rejected: 0 };
    for (const row of listingStatusRows) {
      const key = String(row._id) as keyof typeof listingStatus;
      if (key in listingStatus) listingStatus[key] = row.count;
    }
    const totalListings = Object.values(listingStatus).reduce((sum, count) => sum + count, 0);

    res.json({
      success: true,
      data: {
        stats: {
          totalListings,
          ...listingStatus,
          ...(orderStatsRows[0] ?? {
            totalOrders: 0,
            revenue: 0,
            pendingShipments: 0,
            deliveredOrders: 0,
          }),
        },
        listingStatus: Object.entries(listingStatus).map(([status, count]) => ({ status, count })),
        monthlyRevenue: fillTrend(monthlyRows as any[], months, ['revenue', 'orderCount']),
        recentOrders: await serializeOrders(recentDocs),
      },
    });
  }),
);

/* ------------------------------- Admin dashboard ---------------------------- */
dashboardRouter.get(
  '/admin',
  authenticate,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const months = 6;
    const since = startOfMonthsAgo(months);

    const [userRows, listingStatusRows, orderStatsRows, listingTrendRows, orderTrendRows, categoryRows, applicationTrendRows, recentDocs] =
      await Promise.all([
        usersCollection()
          .aggregate([
            {
              $group: {
                _id: null,
                totalUsers: { $sum: { $cond: [{ $eq: ['$role', 'user'] }, 1, 0] } },
                totalSellers: { $sum: { $cond: [{ $eq: ['$role', 'seller'] }, 1, 0] } },
                approvedSellers: {
                  $sum: { $cond: [{ $and: [{ $eq: ['$role', 'seller'] }, { $eq: ['$sellerStatus', 'approved'] }] }, 1, 0] },
                },
                pendingSellers: {
                  $sum: { $cond: [{ $and: [{ $eq: ['$role', 'seller'] }, { $eq: ['$sellerStatus', 'pending'] }] }, 1, 0] },
                },
                bannedUsers: { $sum: { $cond: [{ $eq: ['$isBanned', true] }, 1, 0] } },
              },
            },
            { $project: { _id: 0 } },
          ])
          .toArray(),
        listingsCollection()
          .aggregate([
            { $match: { isDeleted: { $ne: true } } },
            { $group: { _id: '$status', count: { $sum: 1 } } },
            { $project: { _id: 0, status: '$_id', count: 1 } },
            { $sort: { count: -1 } },
          ])
          .toArray(),
        ordersCollection()
          .aggregate([
            {
              $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                paidOrders: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, 1, 0] } },
                totalRevenue: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] } },
                refundedTotal: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'refunded'] }, '$amount', 0] } },
              },
            },
            { $project: { _id: 0 } },
          ])
          .toArray(),
        listingsCollection()
          .aggregate([
            { $match: { createdAt: { $gte: since }, isDeleted: { $ne: true } } },
            {
              $group: {
                _id: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: 'UTC' } },
                count: { $sum: 1 },
              },
            },
            { $sort: { _id: 1 } },
          ])
          .toArray(),
        ordersCollection()
          .aggregate([
            { $match: { createdAt: { $gte: since } } },
            {
              $group: {
                _id: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: 'UTC' } },
                count: { $sum: 1 },
                revenue: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] } },
              },
            },
            { $sort: { _id: 1 } },
          ])
          .toArray(),
        listingsCollection()
          .aggregate([
            { $match: { isDeleted: { $ne: true } } },
            {
              $lookup: {
                from: COLLECTIONS.categories,
                let: { categoryId: '$categoryId' },
                pipeline: [
                  { $match: { $expr: { $eq: ['$_id', '$$categoryId'] } } },
                  { $project: { name: 1 } },
                ],
                as: 'category',
              },
            },
            {
              $group: {
                _id: { $ifNull: [{ $first: '$category.name' }, 'Uncategorised'] },
                count: { $sum: 1 },
              },
            },
            { $project: { _id: 0, name: '$_id', count: 1 } },
            { $sort: { count: -1 } },
            { $limit: 8 },
          ])
          .toArray(),
        collection(COLLECTIONS.sellerApplications)
          .aggregate([
            { $match: { createdAt: { $gte: since } } },
            {
              $group: {
                _id: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: 'UTC' } },
                applications: { $sum: 1 },
              },
            },
            { $sort: { _id: 1 } },
          ])
          .toArray(),
        ordersCollection().find({}).sort({ createdAt: -1 }).limit(6).toArray(),
      ]);

    const listingStatus = { active: 0, pending: 0, sold: 0, rejected: 0 };
    for (const row of listingStatusRows) {
      const key = String(row._id) as keyof typeof listingStatus;
      if (key in listingStatus) listingStatus[key] = row.count;
    }
    const sellerApplicationRows = await collection(COLLECTIONS.sellerApplications)
      .aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }])
      .toArray();
    const applicationCounts = { pending: 0, approved: 0, rejected: 0 };
    for (const row of sellerApplicationRows) {
      const key = String(row._id) as keyof typeof applicationCounts;
      if (key in applicationCounts) applicationCounts[key] = row.count;
    }

    const userStats = userRows[0] ?? {
      totalUsers: 0,
      totalSellers: 0,
      approvedSellers: 0,
      pendingSellers: 0,
      bannedUsers: 0,
    };
    const orderStats = orderStatsRows[0] ?? {
      totalOrders: 0,
      paidOrders: 0,
      totalRevenue: 0,
      refundedTotal: 0,
    };

    res.json({
      success: true,
      data: {
        stats: {
          ...userStats,
          ...orderStats,
          totalListings: Object.values(listingStatus).reduce((sum, count) => sum + count, 0),
          activeListings: listingStatus.active,
          pendingListings: listingStatus.pending,
          soldListings: listingStatus.sold,
          pendingApplications: applicationCounts.pending,
        },
        listingStatus: Object.entries(listingStatus).map(([status, count]) => ({ status, count })),
        applicationCounts,
        monthly: {
          listings: fillTrend(listingTrendRows as any[], months, ['count']),
          orders: fillTrend(orderTrendRows as any[], months, ['count', 'revenue']),
          applications: fillTrend(applicationTrendRows as any[], months, ['applications']),
        },
        categories: categoryRows.map((row) => ({ name: row._id, count: row.count })),
        recentOrders: await serializeOrders(recentDocs),
        generatedAt: new Date(),
      },
    });
  }),
);

void getUserId;
