import { Router } from 'express';
import { Filter } from 'mongodb';
import { z } from 'zod';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import type { OrderDoc, PaymentDoc } from '../../types.js';
import {
  ApiError,
  asyncHandler,
  escapeRegex,
  isValidId,
  paginationMeta,
  parsePagination,
} from '../../utils/http.js';
import {
  cancelUnpaidOrder,
  ordersCollection,
  paymentsCollection,
  reviewsCollection,
  serializeOrder,
  serializeOrders,
} from './orders.helpers.js';
import { refundPaidOrder } from '../payments/payments.service.js';

/* ---------------------------- Admin orders routes --------------------------- */
export const adminOrdersRouter = Router();
adminOrdersRouter.use(authenticate, requireRole('admin'));

const listQuerySchema = z.object({
  q: z.string().trim().max(100).optional().default(''),
  status: z.enum(['all', 'pending', 'confirmed', 'shipped', 'delivered', 'cancelled', 'refunded']).optional().default('all'),
  paymentStatus: z.enum(['all', 'unpaid', 'paid', 'failed', 'refunded']).optional().default('all'),
  from: z.string().optional().default(''),
  to: z.string().optional().default(''),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

function parseDate(value: string, endOfDay = false): Date | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  if (endOfDay) date.setHours(23, 59, 59, 999);
  return date;
}

adminOrdersRouter.get(
  '/',
  validateQuery(listQuerySchema),
  asyncHandler(async (req, res) => {
    const query = req.validatedQuery as z.infer<typeof listQuerySchema>;
    const { page, limit, skip } = parsePagination(query, 10, 50);
    const and: Filter<OrderDoc>[] = [];

    if (query.status !== 'all') and.push({ status: query.status as OrderDoc['status'] });
    if (query.paymentStatus !== 'all') and.push({ paymentStatus: query.paymentStatus as OrderDoc['paymentStatus'] });
    if (query.q) {
      const regex = new RegExp(escapeRegex(query.q), 'i');
      and.push({
        $or: [
          { _id: regex },
          { 'buyerSnapshot.name': regex },
          { 'buyerSnapshot.email': regex },
          { 'sellerSnapshot.name': regex },
          { 'listingSnapshot.title': regex },
        ],
      });
    }
    const from = parseDate(query.from);
    const to = parseDate(query.to, true);
    if (from) and.push({ createdAt: { $gte: from } });
    if (to) and.push({ createdAt: { $lte: to } });

    const filter: Filter<OrderDoc> = and.length ? { $and: and } : {};
    const [items, total] = await Promise.all([
      ordersCollection().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      ordersCollection().countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: {
        items: await serializeOrders(items),
        pagination: paginationMeta(total, page, limit),
      },
    });
  }),
);

adminOrdersRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!isValidId(id)) throw new ApiError(404, 'Order not found.');
    const order = await ordersCollection().findOne({ _id: id });
    if (!order) throw new ApiError(404, 'Order not found.');

    const [payments, review] = await Promise.all([
      paymentsCollection().find({ orderId: id }).sort({ createdAt: -1 }).toArray(),
      reviewsCollection().findOne({ orderId: id }),
    ]);

    res.json({
      success: true,
      data: {
        ...(await serializeOrder(order)),
        payments: payments.map((payment) => ({
          id: payment._id,
          transactionId: payment.transactionId,
          providerSessionId: payment.providerSessionId ?? null,
          providerPaymentIntentId: payment.providerPaymentIntentId ?? null,
          amount: payment.amount,
          currency: payment.currency,
          method: payment.method,
          status: payment.status,
          gatewayResponse: payment.gatewayResponse ?? {},
          createdAt: payment.createdAt,
          updatedAt: payment.updatedAt,
        })),
        review: review
          ? {
              id: review._id,
              rating: review.rating,
              comment: review.comment,
              createdAt: review.createdAt,
            }
          : null,
      },
    });
  }),
);

adminOrdersRouter.patch(
  '/:id/cancel',
  asyncHandler(async (req, res) => {
    const order = await ordersCollection().findOne({ _id: String(req.params.id) });
    if (!order) throw new ApiError(404, 'Order not found.');
    if (order.paymentStatus !== 'unpaid') {
      throw new ApiError(409, 'Paid orders cannot be cancelled directly. Use refund instead.');
    }
    if (order.status !== 'pending') throw new ApiError(409, `This order is already ${order.status}.`);

    const cancelled = await cancelUnpaidOrder(order);
    if (!cancelled) throw new ApiError(409, 'This order could not be cancelled. Please refresh and try again.');
    const updated = (await ordersCollection().findOne({ _id: order._id }))!;
    res.json({ success: true, message: 'Unpaid order cancelled and listing released.', data: await serializeOrder(updated) });
  }),
);

const refundSchema = z.object({
  reason: z.string().trim().max(300).optional().default(''),
  relist: z.boolean().optional().default(false),
});

adminOrdersRouter.patch(
  '/:id/refund',
  validateBody(refundSchema),
  asyncHandler(async (req, res) => {
    const order = await ordersCollection().findOne({ _id: String(req.params.id) });
    if (!order) throw new ApiError(404, 'Order not found.');
    const body = req.body as z.infer<typeof refundSchema>;
    const data = await refundPaidOrder(order._id, { reason: body.reason, relist: body.relist });
    res.json({ success: true, message: 'Order refunded and both parties notified.', data });
  }),
);

/* ------------------------- Admin transactions routes ------------------------ */
export const adminTransactionsRouter = Router();
adminTransactionsRouter.use(authenticate, requireRole('admin'));

const txnQuerySchema = z.object({
  q: z.string().trim().max(100).optional().default(''),
  status: z.enum(['all', 'pending', 'paid', 'failed', 'refunded']).optional().default('all'),
  method: z.string().trim().max(30).optional().default(''),
  from: z.string().optional().default(''),
  to: z.string().optional().default(''),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

adminTransactionsRouter.get(
  '/',
  validateQuery(txnQuerySchema),
  asyncHandler(async (req, res) => {
    const query = req.validatedQuery as z.infer<typeof txnQuerySchema>;
    const { page, limit, skip } = parsePagination(query, 10, 50);
    const and: Filter<PaymentDoc>[] = [];

    if (query.status !== 'all') and.push({ status: query.status as PaymentDoc['status'] });
    if (query.method) and.push({ method: query.method.toLowerCase() });
    if (query.q) {
      const regex = new RegExp(escapeRegex(query.q), 'i');
      and.push({ $or: [{ transactionId: regex }, { orderId: regex }, { providerSessionId: regex }] });
    }
    const from = parseDate(query.from);
    const to = parseDate(query.to, true);
    if (from) and.push({ createdAt: { $gte: from } });
    if (to) and.push({ createdAt: { $lte: to } });

    const filter: Filter<PaymentDoc> = and.length ? { $and: and } : {};
    const [payments, total] = await Promise.all([
      paymentsCollection().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      paymentsCollection().countDocuments(filter),
    ]);

    const orderIds = [...new Set(payments.map((payment) => payment.orderId))];
    const orders = await ordersCollection().find({ _id: { $in: orderIds } }).toArray();
    const orderMap = new Map(orders.map((order) => [order._id, order]));

    const summaryRows = await paymentsCollection()
      .aggregate([
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            volume: { $sum: '$amount' },
          },
        },
      ])
      .toArray();
    const summary = { paidVolume: 0, paidCount: 0, refundedVolume: 0, refundedCount: 0, pendingCount: 0, failedCount: 0 };
    for (const row of summaryRows) {
      if (row._id === 'paid') {
        summary.paidVolume = row.volume;
        summary.paidCount = row.count;
      } else if (row._id === 'refunded') {
        summary.refundedVolume = row.volume;
        summary.refundedCount = row.count;
      } else if (row._id === 'pending') summary.pendingCount = row.count;
      else if (row._id === 'failed') summary.failedCount = row.count;
    }

    res.json({
      success: true,
      data: {
        items: payments.map((payment) => {
          const order = orderMap.get(payment.orderId);
          return {
            id: payment._id,
            transactionId: payment.transactionId,
            orderId: payment.orderId,
            amount: payment.amount,
            currency: payment.currency,
            method: payment.method,
            status: payment.status,
            providerSessionId: payment.providerSessionId ?? null,
            createdAt: payment.createdAt,
            updatedAt: payment.updatedAt,
            orderStatus: order?.status ?? null,
            orderPaymentStatus: order?.paymentStatus ?? null,
            listingTitle: order?.listingSnapshot.title ?? 'Order unavailable',
            buyer: {
              id: order?.buyerId ?? '',
              name: order?.buyerSnapshot.name ?? 'Buyer',
              email: order?.buyerSnapshot.email ?? '',
            },
            seller: {
              id: order?.sellerId ?? '',
              name: order?.sellerSnapshot.businessName || order?.sellerSnapshot.name || 'Seller',
            },
          };
        }),
        summary,
        pagination: paginationMeta(total, page, limit),
      },
    });
  }),
);
