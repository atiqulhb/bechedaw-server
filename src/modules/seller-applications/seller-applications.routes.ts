import { Router } from 'express';
import { z } from 'zod';
import { COLLECTIONS, collection } from '../../config/database.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import type { SellerApplicationDoc } from '../../types.js';
import {
  ApiError,
  asyncHandler,
  newId,
  escapeRegex,
  paginationMeta,
  parsePagination,
} from '../../utils/http.js';
import { notifyUser } from '../notifications/notifications.service.js';
import { findUserById, findUsersByIds, getUserId, updateUserById } from '../users/user.repository.js';

export function sellerApplicationsCollection() {
  return collection<SellerApplicationDoc>(COLLECTIONS.sellerApplications);
}

const applicationSchema = z.object({
  businessName: z.string().trim().min(2, 'Business name must be at least 2 characters').max(100),
  businessDescription: z
    .string()
    .trim()
    .min(20, 'Tell the admin about your business in at least 20 characters')
    .max(1000),
  nidOrDocument: z
    .string()
    .trim()
    .min(1, 'Upload your NID or a supporting document')
    .max(600, 'Document reference is too long')
    .refine(
      (value) => value.startsWith('cloudinary:') || /^https?:\/\//i.test(value),
      'Upload a document or provide a valid https link',
    ),
});

const rejectSchema = z.object({
  reason: z.string().trim().min(3, 'Add a short reason for the applicant').max(500),
});

function serializeApplication(app: SellerApplicationDoc, user?: any, isAdmin = false) {
  return {
    id: app._id,
    userId: app.userId,
    businessName: app.businessName,
    businessDescription: app.businessDescription,
    status: app.status,
    reviewNote: app.reviewNote ?? '',
    reviewedBy: app.reviewedBy ?? null,
    reviewedAt: app.reviewedAt ?? null,
    createdAt: app.createdAt,
    updatedAt: app.updatedAt,
    ...(isAdmin
      ? {
          hasDocument: Boolean(app.nidOrDocument),
          documentUrl: `/api/admin/seller-applications/${app._id}/document`,
          applicant: user
            ? {
                id: getUserId(user),
                name: user.name,
                email: user.email,
                image: user.image ?? null,
                role: user.role,
                sellerStatus: user.sellerStatus ?? null,
                isBanned: Boolean(user.isBanned),
                createdAt: user.createdAt,
              }
            : null,
        }
      : {}),
  };
}

/* ------------------------- Applicant (authenticated) ----------------------- */
export const sellerApplicationsRouter = Router();
sellerApplicationsRouter.use(authenticate);

sellerApplicationsRouter.get(
  '/me',
  asyncHandler(async (req, res) => {
    const application = await sellerApplicationsCollection()
      .find({ userId: req.auth!.userId })
      .sort({ createdAt: -1 })
      .limit(1)
      .toArray();

    res.json({
      success: true,
      data: {
        application: application[0] ? serializeApplication(application[0]) : null,
        role: req.user!.role,
        sellerStatus: req.user!.sellerStatus ?? null,
      },
    });
  }),
);

sellerApplicationsRouter.post(
  '/',
  validateBody(applicationSchema),
  asyncHandler(async (req, res) => {
    const user = req.user!;
    if (user.role === 'admin') throw new ApiError(409, 'Admins do not need a seller account.');
    if (user.role === 'seller' && user.sellerStatus === 'approved') {
      throw new ApiError(409, 'Your account is already an approved seller.');
    }

    const existingPending = await sellerApplicationsCollection().findOne({
      userId: req.auth!.userId,
      status: 'pending',
    });
    if (existingPending) {
      throw new ApiError(409, 'You already have a pending seller application.');
    }

    const body = req.body as z.infer<typeof applicationSchema>;
    const now = new Date();
    const app: SellerApplicationDoc = {
      _id: newId(),
      userId: req.auth!.userId,
      businessName: body.businessName,
      businessDescription: body.businessDescription,
      nidOrDocument: body.nidOrDocument,
      status: 'pending',
      reviewedBy: null,
      reviewedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    await sellerApplicationsCollection().insertOne(app);

    // A pending application marks the account as awaiting seller verification.
    await updateUserById(req.auth!.userId, { sellerStatus: 'pending' });

    res.status(201).json({
      success: true,
      message: 'Seller application submitted. An admin will review it shortly.',
      data: serializeApplication(app),
    });
  }),
);

/* ------------------------------ Admin routes ------------------------------- */
export const adminSellerApplicationsRouter = Router();
adminSellerApplicationsRouter.use(authenticate, requireRole('admin'));

const listQuerySchema = z.object({
  status: z.enum(['all', 'pending', 'approved', 'rejected']).optional().default('all'),
  q: z.string().trim().max(100).optional().default(''),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

adminSellerApplicationsRouter.get(
  '/',
  validateQuery(listQuerySchema),
  asyncHandler(async (req, res) => {
    const query = req.validatedQuery as z.infer<typeof listQuerySchema>;
    const { page, limit, skip } = parsePagination(query, 10, 50);
    const match: Record<string, unknown> = {};
    if (query.status !== 'all') match.status = query.status;

    const apps = await sellerApplicationsCollection()
      .find(match)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .toArray();

    const userIds = apps.map((app) => app.userId);
    const users = await findUsersByIds(userIds);

    let filtered = apps;
    if (query.q) {
      const regex = new RegExp(escapeRegex(query.q), 'i');
      filtered = apps.filter((app) => {
        const user = users.get(app.userId);
        return (
          regex.test(app.businessName) ||
          regex.test(user?.name ?? '') ||
          regex.test(user?.email ?? '')
        );
      });
    }

    const countsAgg = await sellerApplicationsCollection()
      .aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }])
      .toArray();
    const counts = { pending: 0, approved: 0, rejected: 0, all: 0 };
    for (const row of countsAgg) {
      const key = String(row._id) as 'pending' | 'approved' | 'rejected';
      if (key in counts) counts[key] = row.count;
      counts.all += row.count;
    }

    // If a search term is used, total should reflect matched records, not the raw DB total.
    const total = query.q
      ? (await sellerApplicationsCollection().find(match).toArray()).filter((app) => {
          const user = users.get(app.userId);
          const regex = new RegExp(escapeRegex(query.q as string), 'i');
          return regex.test(app.businessName) || regex.test(user?.name ?? '') || regex.test(user?.email ?? '');
        }).length
      : await sellerApplicationsCollection().countDocuments(match);

    res.json({
      success: true,
      data: {
        items: filtered.map((app) => serializeApplication(app, users.get(app.userId), true)),
        counts,
        pagination: paginationMeta(total, page, limit),
      },
    });
  }),
);

adminSellerApplicationsRouter.get(
  '/:id/document',
  asyncHandler(async (req, res) => {
    const app = await sellerApplicationsCollection().findOne({ _id: req.params.id });
    if (!app) throw new ApiError(404, 'Application not found.');

    if (/^https?:\/\//i.test(app.nidOrDocument)) {
      res.redirect(app.nidOrDocument);
      return;
    }

    if (app.nidOrDocument.startsWith('cloudinary:')) {
      const [, resourceType, ...rest] = app.nidOrDocument.split(':');
      const publicId = rest.join(':');
      const { privateDocumentUrl } = await import('../../config/cloudinary.js');
      const signed = privateDocumentUrl(resourceType, publicId);
      if (!signed) throw new ApiError(503, 'Document storage is not configured.');
      res.redirect(signed);
      return;
    }

    throw new ApiError(404, 'Document is not available.');
  }),
);

adminSellerApplicationsRouter.patch(
  '/:id/approve',
  asyncHandler(async (req, res) => {
    const app = await sellerApplicationsCollection().findOne({ _id: req.params.id });
    if (!app) throw new ApiError(404, 'Application not found.');
    if (app.status !== 'pending') throw new ApiError(409, `This application is already ${app.status}.`);

    const user = await findUserById(app.userId);
    if (!user) throw new ApiError(404, 'Applicant account not found.');
    if (user.isBanned) throw new ApiError(409, 'Unban the applicant before approving their seller application.');

    const now = new Date();
    await sellerApplicationsCollection().updateOne(
      { _id: app._id, status: 'pending' },
      {
        $set: {
          status: 'approved',
          reviewedBy: req.auth!.userId,
          reviewedAt: now,
          reviewNote: '',
          updatedAt: now,
        },
      },
    );

    await updateUserById(app.userId, {
      role: 'seller',
      sellerStatus: 'approved',
      businessName: app.businessName,
      businessDescription: app.businessDescription,
    });

    await notifyUser(app.userId, {
      type: 'seller.approved',
      title: 'You are now an approved seller',
      message: 'Your seller application was approved. You can now create listings from your seller dashboard.',
      link: '/dashboard/seller/listings/create',
    });

    res.json({
      success: true,
      message: `${user.name} is now an approved seller.`,
    });
  }),
);

adminSellerApplicationsRouter.patch(
  '/:id/reject',
  validateBody(rejectSchema),
  asyncHandler(async (req, res) => {
    const app = await sellerApplicationsCollection().findOne({ _id: req.params.id });
    if (!app) throw new ApiError(404, 'Application not found.');
    if (app.status !== 'pending') throw new ApiError(409, `This application is already ${app.status}.`);

    const { reason } = req.body as z.infer<typeof rejectSchema>;
    const now = new Date();

    await sellerApplicationsCollection().updateOne(
      { _id: app._id, status: 'pending' },
      {
        $set: {
          status: 'rejected',
          reviewedBy: req.auth!.userId,
          reviewedAt: now,
          reviewNote: reason,
          updatedAt: now,
        },
      },
    );

    // Rejected applicants continue as buyers; sellerStatus is kept only for the status UI/notification.
    await updateUserById(app.userId, { role: 'user', sellerStatus: 'rejected' });

    await notifyUser(app.userId, {
      type: 'seller.rejected',
      title: 'Seller application not approved',
      message: `Your seller application was not approved. Reason: ${reason}`,
      link: '/dashboard/user/become-seller',
    });

    res.json({
      success: true,
      message: 'Application rejected and applicant notified.',
    });
  }),
);

