import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { ApiError, asyncHandler, escapeRegex, paginationMeta, parsePagination } from '../../utils/http.js';
import { listingsCollection, serializeListings } from '../listings/listings.helpers.js';
import { notifyUser } from '../notifications/notifications.service.js';
import { ordersCollection, serializeOrders } from '../orders/orders.helpers.js';
import { findUserById, getUserId, updateUserById, usersCollection } from './user.repository.js';

const router = Router();
router.use(authenticate, requireRole('admin'));

const listQuerySchema = z.object({
  q: z.string().trim().max(100).optional().default(''),
  status: z.enum(['all', 'pending', 'approved', 'rejected', 'banned']).optional().default('all'),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

router.get(
  '/',
  validateQuery(listQuerySchema),
  asyncHandler(async (req, res) => {
    const query = req.validatedQuery as z.infer<typeof listQuerySchema>;
    const { page, limit, skip } = parsePagination(query, 10, 50);

    const match: Record<string, unknown> = { role: 'seller' };
    if (query.status === 'banned') match.isBanned = true;
    else if (query.status !== 'all') match.sellerStatus = query.status;
    if (query.q) {
      const regex = new RegExp(escapeRegex(query.q), 'i');
      match.$or = [{ name: regex }, { email: regex }, { businessName: regex }];
    }

    const pipeline: any[] = [
      { $match: match },
      {
        $lookup: {
          from: 'listings',
          let: { uid: { $toString: '$_id' } },
          pipeline: [
            { $match: { $expr: { $and: [{ $eq: ['$sellerId', '$$uid'] }, { $ne: ['$isDeleted', true] }] } } },
            {
              $group: {
                _id: null,
                listingCount: { $sum: 1 },
                activeListings: { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
                pendingListings: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
                soldListings: { $sum: { $cond: [{ $eq: ['$status', 'sold'] }, 1, 0] } },
              },
            },
          ],
          as: 'listingStats',
        },
      },
      {
        $lookup: {
          from: 'orders',
          let: { uid: { $toString: '$_id' } },
          pipeline: [
            { $match: { $expr: { $eq: ['$sellerId', '$$uid'] } } },
            {
              $group: {
                _id: null,
                ordersCount: { $sum: 1 },
                salesCount: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, 1, 0] } },
                revenue: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] } },
              },
            },
          ],
          as: 'salesStats',
        },
      },
      {
        $addFields: {
          listingCount: { $ifNull: [{ $first: '$listingStats.listingCount' }, 0] },
          activeListings: { $ifNull: [{ $first: '$listingStats.activeListings' }, 0] },
          pendingListings: { $ifNull: [{ $first: '$listingStats.pendingListings' }, 0] },
          soldListings: { $ifNull: [{ $first: '$listingStats.soldListings' }, 0] },
          ordersCount: { $ifNull: [{ $first: '$salesStats.ordersCount' }, 0] },
          salesCount: { $ifNull: [{ $first: '$salesStats.salesCount' }, 0] },
          revenue: { $ifNull: [{ $first: '$salesStats.revenue' }, 0] },
        },
      },
      { $project: { listingStats: 0, salesStats: 0 } },
      { $sort: { createdAt: -1 } },
      { $skip: skip },
      { $limit: limit },
    ];

    const [items, total] = await Promise.all([
      usersCollection().aggregate(pipeline).toArray(),
      usersCollection().countDocuments(match),
    ]);

    res.json({
      success: true,
      data: {
        items: items.map((seller) => ({
          id: String(seller._id),
          name: seller.name,
          email: seller.email,
          image: seller.image ?? null,
          phone: seller.phone ?? '',
          address: seller.address ?? '',
          role: seller.role,
          sellerStatus: seller.sellerStatus ?? null,
          isBanned: Boolean(seller.isBanned),
          businessName: seller.businessName ?? '',
          businessDescription: seller.businessDescription ?? '',
          listingCount: seller.listingCount,
          activeListings: seller.activeListings,
          pendingListings: seller.pendingListings,
          soldListings: seller.soldListings,
          ordersCount: seller.ordersCount,
          salesCount: seller.salesCount,
          revenue: seller.revenue,
          createdAt: seller.createdAt,
        })),
        pagination: paginationMeta(total, page, limit),
      },
    });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const seller = await findUserById(String(req.params.id));
    if (!seller || seller.role !== 'seller') throw new ApiError(404, 'Seller not found.');
    const sellerId = getUserId(seller);

    const [listingDocs, orderDocs] = await Promise.all([
      listingsCollection().find({ sellerId, isDeleted: { $ne: true } }).sort({ createdAt: -1 }).toArray(),
      ordersCollection().find({ sellerId }).sort({ createdAt: -1 }).limit(30).toArray(),
    ]);

    const paidOrders = orderDocs.filter((order) => order.paymentStatus === 'paid');
    res.json({
      success: true,
      data: {
        seller: {
          id: sellerId,
          name: seller.name,
          email: seller.email,
          image: seller.image ?? null,
          phone: seller.phone ?? '',
          address: seller.address ?? '',
          sellerStatus: seller.sellerStatus ?? null,
          isBanned: Boolean(seller.isBanned),
          businessName: seller.businessName ?? '',
          businessDescription: seller.businessDescription ?? '',
          createdAt: seller.createdAt,
        },
        stats: {
          listingCount: listingDocs.length,
          activeListings: listingDocs.filter((listing) => listing.status === 'active').length,
          pendingListings: listingDocs.filter((listing) => listing.status === 'pending').length,
          soldListings: listingDocs.filter((listing) => listing.status === 'sold').length,
          ordersCount: orderDocs.length,
          salesCount: paidOrders.length,
          revenue: paidOrders.reduce((sum, order) => sum + order.amount, 0),
        },
        listings: await serializeListings(listingDocs, true),
        sales: await serializeOrders(orderDocs),
      },
    });
  }),
);

const banSchema = z.object({ isBanned: z.boolean() });

router.patch(
  '/:id/ban',
  validateBody(banSchema),
  asyncHandler(async (req, res) => {
    const seller = await findUserById(String(req.params.id));
    if (!seller || seller.role !== 'seller') throw new ApiError(404, 'Seller not found.');
    const { isBanned } = req.body as z.infer<typeof banSchema>;
    if (Boolean(seller.isBanned) === isBanned) {
      res.json({ success: true, message: `Seller is already ${isBanned ? 'suspended' : 'active'}.` });
      return;
    }

    await updateUserById(getUserId(seller), { isBanned });
    await notifyUser(getUserId(seller), {
      type: isBanned ? 'account.suspended' : 'account.restored',
      title: isBanned ? 'Your seller account has been suspended' : 'Your seller account has been restored',
      message: isBanned
        ? 'An admin suspended your seller account. Your listings are hidden from the marketplace while suspended.'
        : 'An admin restored your seller account. Your active listings are visible again.',
      link: '/dashboard/seller',
    });

    res.json({
      success: true,
      message: isBanned ? `${seller.name} has been suspended.` : `${seller.name} has been reinstated.`,
    });
  }),
);

export default router;
