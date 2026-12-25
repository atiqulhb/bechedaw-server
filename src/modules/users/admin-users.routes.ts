import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import type { SellerApplicationDoc } from '../../types.js';
import {
  ApiError,
  asyncHandler,
  escapeRegex,
  newId,
  paginationMeta,
  parsePagination,
} from '../../utils/http.js';
import { notifyUser } from '../notifications/notifications.service.js';
import { ordersCollection, serializeOrders } from '../orders/orders.helpers.js';
import {
  sellerApplicationsCollection,
} from '../seller-applications/seller-applications.routes.js';
import { findUserById, getUserId, updateUserById, usersCollection } from './user.repository.js';

const router = Router();
router.use(authenticate, requireRole('admin'));

const listQuerySchema = z.object({
  q: z.string().trim().max(100).optional().default(''),
  status: z.enum(['all', 'active', 'banned', 'seller_applicant']).optional().default('all'),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

router.get(
  '/',
  validateQuery(listQuerySchema),
  asyncHandler(async (req, res) => {
    const query = req.validatedQuery as z.infer<typeof listQuerySchema>;
    const { page, limit, skip } = parsePagination(query, 10, 50);
    const now = new Date();

    const match: Record<string, unknown> = { role: 'user' };
    if (query.status === 'active') {
      match.isBanned = { $ne: true };
      match.sellerStatus = { $ne: 'pending' };
    } else if (query.status === 'banned') {
      match.isBanned = true;
    } else if (query.status === 'seller_applicant') {
      match.sellerStatus = 'pending';
    }
    if (query.q) {
      const regex = new RegExp(escapeRegex(query.q), 'i');
      match.$or = [{ name: regex }, { email: regex }];
    }

    const pipeline: any[] = [
      { $match: match },
      {
        $lookup: {
          from: 'orders',
          let: { uid: { $toString: '$_id' } },
          pipeline: [
            { $match: { $expr: { $eq: ['$buyerId', '$$uid'] } } },
            {
              $group: {
                _id: null,
                orderCount: { $sum: 1 },
                totalSpent: {
                  $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] },
                },
              },
            },
          ],
          as: 'orderStats',
        },
      },
      {
        $addFields: {
          orderCount: { $ifNull: [{ $first: '$orderStats.orderCount' }, 0] },
          totalSpent: { $ifNull: [{ $first: '$orderStats.totalSpent' }, 0] },
        },
      },
      { $project: { orderStats: 0 } },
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
        items: items.map((user) => ({
          id: String(user._id),
          name: user.name,
          email: user.email,
          image: user.image ?? null,
          phone: user.phone ?? '',
          address: user.address ?? '',
          role: user.role,
          sellerStatus: user.sellerStatus ?? null,
          isBanned: Boolean(user.isBanned),
          orderCount: user.orderCount,
          totalSpent: user.totalSpent,
          createdAt: user.createdAt,
        })),
        pagination: paginationMeta(total, page, limit),
      },
    });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const user = await findUserById(String(req.params.id));
    if (!user) throw new ApiError(404, 'User not found.');
    const userId = getUserId(user);
    const [orders, applications] = await Promise.all([
      ordersCollection().find({ buyerId: userId }).sort({ createdAt: -1 }).limit(20).toArray(),
      sellerApplicationsCollection().find({ userId }).sort({ createdAt: -1 }).limit(5).toArray(),
    ]);

    res.json({
      success: true,
      data: {
        user: {
          id: userId,
          name: user.name,
          email: user.email,
          image: user.image ?? null,
          phone: user.phone ?? '',
          address: user.address ?? '',
          role: user.role,
          sellerStatus: user.sellerStatus ?? null,
          isBanned: Boolean(user.isBanned),
          businessName: user.businessName ?? '',
          businessDescription: user.businessDescription ?? '',
          createdAt: user.createdAt,
        },
        orders: await serializeOrders(orders),
        applications: applications.map((app: SellerApplicationDoc) => ({
          id: app._id,
          businessName: app.businessName,
          status: app.status,
          reviewNote: app.reviewNote ?? '',
          createdAt: app.createdAt,
          reviewedAt: app.reviewedAt ?? null,
        })),
      },
    });
  }),
);

const banSchema = z.object({ isBanned: z.boolean() });

router.patch(
  '/:id/ban',
  validateBody(banSchema),
  asyncHandler(async (req, res) => {
    const user = await findUserById(String(req.params.id));
    if (!user) throw new ApiError(404, 'User not found.');
    if (user.role === 'admin') throw new ApiError(409, 'Admin accounts cannot be banned.');
    const { isBanned } = req.body as z.infer<typeof banSchema>;
    if (Boolean(user.isBanned) === isBanned) {
      res.json({ success: true, message: `User is already ${isBanned ? 'banned' : 'active'}.` });
      return;
    }

    await updateUserById(getUserId(user), { isBanned });
    await notifyUser(getUserId(user), {
      type: isBanned ? 'account.banned' : 'account.restored',
      title: isBanned ? 'Your account has been suspended' : 'Your account has been restored',
      message: isBanned
        ? 'An admin suspended your Bechedaw account. You cannot place orders or access protected features while suspended.'
        : 'Your Bechedaw account has been restored. You can sign in and use the marketplace again.',
    });

    res.json({
      success: true,
      message: isBanned ? `${user.name} has been banned.` : `${user.name} has been unbanned.`,
    });
  }),
);

router.patch(
  '/:id/promote',
  asyncHandler(async (req, res) => {
    const user = await findUserById(String(req.params.id));
    if (!user) throw new ApiError(404, 'User not found.');
    if (user.role === 'seller') throw new ApiError(409, 'This account is already a seller.');
    if (user.role === 'admin') throw new ApiError(409, 'Admin accounts cannot be promoted.');
    if (user.isBanned) throw new ApiError(409, 'Unban this user before promoting them to seller.');

    const userId = getUserId(user);
    const now = new Date();
    const businessName = user.businessName || user.name;
    const businessDescription =
      user.businessDescription || `${user.name} sells verified pre-owned items on Bechedaw.com.`;

    const pending = await sellerApplicationsCollection().findOne({ userId, status: 'pending' });
    if (pending) {
      await sellerApplicationsCollection().updateOne(
        { _id: pending._id, status: 'pending' },
        {
          $set: {
            status: 'approved',
            reviewNote: 'Promoted directly by admin.',
            reviewedBy: req.auth!.userId,
            reviewedAt: now,
            updatedAt: now,
          },
        },
      );
    } else {
      await sellerApplicationsCollection().insertOne({
        _id: newId(),
        userId,
        businessName,
        businessDescription,
        nidOrDocument: 'promoted-by-admin',
        status: 'approved',
        reviewNote: 'Promoted directly by admin.',
        reviewedBy: req.auth!.userId,
        reviewedAt: now,
        createdAt: now,
        updatedAt: now,
      } as SellerApplicationDoc);
    }

    await updateUserById(userId, {
      role: 'seller',
      sellerStatus: 'approved',
      businessName,
      businessDescription,
    });

    await notifyUser(userId, {
      type: 'seller.approved',
      title: 'You have been promoted to seller',
      message: 'An admin approved your account as a seller. You can now create listings from your seller dashboard.',
      link: '/dashboard/seller/listings/create',
    });

    res.json({
      success: true,
      message: `${user.name} is now an approved seller.`,
      data: { id: userId, role: 'seller', sellerStatus: 'approved' },
    });
  }),
);

export default router;
