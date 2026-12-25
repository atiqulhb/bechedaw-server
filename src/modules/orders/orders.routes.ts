import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireRole } from '../../middleware/auth.js';
import type { OrderDoc } from '../../types.js';
import { ApiError, asyncHandler, isValidId, newId } from '../../utils/http.js';
import { categoriesCollection } from '../categories/categories.routes.js';
import { listingsCollection } from '../listings/listings.helpers.js';
import { notifyUser } from '../notifications/notifications.service.js';
import { findUserById } from '../users/user.repository.js';
import {
  cancelUnpaidOrder,
  countOpenOrders,
  expireStaleOrders,
  ordersCollection,
  releaseReservation,
  reservationExpiry,
  serializeOrder,
  serializeOrders,
} from './orders.helpers.js';

const router = Router();
router.use(authenticate, requireRole('user', 'seller'));

const shippingAddressSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required').max(100),
  phone: z
    .string()
    .trim()
    .min(7, 'Enter a valid phone number')
    .max(20)
    .regex(/^[0-9+\-\s()]+$/, 'Phone can only contain digits, spaces, +, -, and parentheses'),
  address: z.string().trim().min(10, 'Enter a complete delivery address').max(300),
  city: z.string().trim().min(2, 'City is required').max(60),
  note: z.string().trim().max(300).optional().default(''),
});

const createOrderSchema = z.object({ listingId: z.string().trim().min(1) });

async function findBuyerOrder(id: string, buyerId: string) {
  if (!isValidId(id)) throw new ApiError(404, 'Order not found.');
  const order = await ordersCollection().findOne({ _id: id, buyerId });
  if (!order) throw new ApiError(404, 'Order not found.');
  return order;
}

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, 'A listing is required.');

    const { listingId } = parsed.data;
    if (!isValidId(listingId)) throw new ApiError(404, 'Listing not found.');

    const buyerId = req.auth!.userId;
    const buyer = req.user!;

    const openOrders = await countOpenOrders(buyerId);
    if (openOrders >= 5) {
      throw new ApiError(429, 'You have too many unpaid orders. Cancel one before starting another checkout.');
    }

    const now = new Date();
    const orderId = newId();
    const expiry = reservationExpiry(now);

    // Atomically claim the listing. Only one buyer can reserve an available listing.
    const reserved = await listingsCollection().findOneAndUpdate(
      {
        _id: listingId,
        status: 'active',
        isDeleted: { $ne: true },
        sellerId: { $ne: buyerId },
        $or: [
          { reservedUntil: { $exists: false } },
          { reservedUntil: null },
          { reservedUntil: { $lte: now } },
        ],
      },
      { $set: { reservedByOrderId: orderId, reservedUntil: expiry, updatedAt: now } },
      { returnDocument: 'after' },
    );

    if (!reserved) {
      const listing = await listingsCollection().findOne({ _id: listingId, isDeleted: { $ne: true } });
      if (!listing) throw new ApiError(404, 'Listing not found.');
      if (listing.sellerId === buyerId) throw new ApiError(409, 'You cannot buy your own listing.');
      if (listing.status === 'sold') throw new ApiError(409, 'This item has already been sold.');
      if (listing.status !== 'active') throw new ApiError(409, 'This listing is not available for purchase.');
      throw new ApiError(409, 'Another buyer is currently checking out this item. Please try again shortly.');
    }

    const seller = await findUserById(reserved.sellerId);
    const category = await categoriesCollection().findOne({ _id: reserved.categoryId });
    if (!seller || seller.role !== 'seller' || seller.sellerStatus !== 'approved' || seller.isBanned) {
      await releaseReservation(listingId, orderId);
      throw new ApiError(409, 'This seller is not currently able to fulfil orders.');
    }
    if (category && !category.isActive) {
      await releaseReservation(listingId, orderId);
      throw new ApiError(409, 'This listing category is no longer available.');
    }

    const order: OrderDoc = {
      _id: orderId,
      buyerId,
      sellerId: reserved.sellerId,
      listingId: reserved._id,
      amount: reserved.price,
      currency: 'BDT',
      status: 'pending',
      paymentStatus: 'unpaid',
      shippingAddress: {
        fullName: buyer.name ?? '',
        phone: buyer.phone ?? '',
        address: buyer.address ?? '',
        city: '',
        note: '',
      },
      listingSnapshot: {
        title: reserved.title,
        image: reserved.images[0] ?? '',
        condition: reserved.condition,
        location: reserved.location,
      },
      buyerSnapshot: {
        name: buyer.name ?? '',
        email: buyer.email ?? '',
        phone: buyer.phone ?? '',
      },
      sellerSnapshot: {
        name: seller.name ?? '',
        businessName: seller.businessName ?? '',
      },
      reservedUntil: expiry,
      paidAt: null,
      shippedAt: null,
      deliveredAt: null,
      cancelledAt: null,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await ordersCollection().insertOne(order);
    } catch (error) {
      await releaseReservation(listingId, orderId);
      throw error;
    }

    res.status(201).json({
      success: true,
      message: 'Item reserved. Confirm your delivery details and complete payment within 20 minutes.',
      data: await serializeOrder(order),
    });
  }),
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const buyerId = req.auth!.userId;
    await expireStaleOrders(buyerId);
    const orders = await ordersCollection().find({ buyerId }).sort({ createdAt: -1 }).toArray();
    res.json({ success: true, data: await serializeOrders(orders) });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    await expireStaleOrders(req.auth!.userId);
    const order = await findBuyerOrder(String(req.params.id), req.auth!.userId);
    const data = await serializeOrder(order);
    if (order.paymentStatus === 'paid' || order.paymentStatus === 'refunded') {
      const payment = await paymentsLookup(order._id);
      (data as any).payment = payment;
    }
    res.json({ success: true, data });
  }),
);

async function paymentsLookup(orderId: string) {
  const { paymentsCollection } = await import('./orders.helpers.js');
  const payment = await paymentsCollection()
    .find({ orderId, status: { $in: ['paid', 'refunded'] } })
    .sort({ createdAt: -1 })
    .limit(1)
    .toArray();
  if (!payment[0]) return null;
  return {
    id: payment[0]._id,
    transactionId: payment[0].transactionId,
    amount: payment[0].amount,
    method: payment[0].method,
    status: payment[0].status,
    createdAt: payment[0].createdAt,
  };
}

router.patch(
  '/:id/shipping',
  asyncHandler(async (req, res) => {
    const parsed = shippingAddressSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(
        400,
        'Please check the highlighted fields.',
        parsed.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
      );
    }

    const order = await findBuyerOrder(String(req.params.id), req.auth!.userId);
    if (order.status !== 'pending' || order.paymentStatus !== 'unpaid') {
      throw new ApiError(409, 'Delivery details can only be changed before payment.');
    }
    if (!order.reservedUntil || new Date(order.reservedUntil) <= new Date()) {
      await cancelUnpaidOrder(order);
      throw new ApiError(409, 'This checkout reservation has expired. Please start a new order.');
    }

    const now = new Date();
    const expiry = reservationExpiry(now);
    const address = parsed.data;

    await ordersCollection().updateOne(
      { _id: order._id, status: 'pending', paymentStatus: 'unpaid' },
      {
        $set: {
          shippingAddress: address,
          'buyerSnapshot.phone': address.phone,
          reservedUntil: expiry,
          updatedAt: now,
        },
      },
    );
    await listingsCollection().updateOne(
      { _id: order.listingId, reservedByOrderId: order._id },
      { $set: { reservedUntil: expiry, updatedAt: now } },
    );

    const updated = (await ordersCollection().findOne({ _id: order._id }))!;
    res.json({
      success: true,
      message: 'Delivery details saved. Your reservation was extended by 20 minutes.',
      data: await serializeOrder(updated),
    });
  }),
);

router.post(
  '/:id/cancel',
  asyncHandler(async (req, res) => {
    const order = await findBuyerOrder(String(req.params.id), req.auth!.userId);
    if (order.status === 'cancelled') {
      res.json({ success: true, message: 'Order is already cancelled.', data: await serializeOrder(order) });
      return;
    }
    if (order.paymentStatus !== 'unpaid' || order.status !== 'pending') {
      throw new ApiError(409, 'Paid orders cannot be cancelled here. Contact support to request a refund.');
    }

    const cancelled = await cancelUnpaidOrder(order);
    if (!cancelled) throw new ApiError(409, 'This order could not be cancelled. Please refresh and try again.');

    const updated = (await ordersCollection().findOne({ _id: order._id }))!;
    res.json({
      success: true,
      message: 'Order cancelled and the item was released.',
      data: await serializeOrder(updated),
    });
  }),
);

router.post(
  '/:id/deliver',
  asyncHandler(async (req, res) => {
    const order = await findBuyerOrder(String(req.params.id), req.auth!.userId);
    if (order.status === 'delivered') {
      res.json({ success: true, message: 'Order is already marked as delivered.', data: await serializeOrder(order) });
      return;
    }
    if (order.status !== 'shipped') {
      throw new ApiError(409, 'You can only confirm delivery after the seller has marked the item as shipped.');
    }

    const now = new Date();
    const result = await ordersCollection().updateOne(
      { _id: order._id, status: 'shipped' },
      { $set: { status: 'delivered', deliveredAt: now, updatedAt: now } },
    );
    if (!result.modifiedCount) throw new ApiError(409, 'Order status changed. Please refresh and try again.');

    await notifyUser(order.sellerId, {
      type: 'order.delivered',
      title: 'Buyer confirmed delivery',
      message: `Order #${order._id.slice(-6).toUpperCase()} for "${order.listingSnapshot.title}" was marked as delivered.`,
      link: '/dashboard/seller/sales',
    });

    const updated = (await ordersCollection().findOne({ _id: order._id }))!;
    res.json({
      success: true,
      message: 'Delivery confirmed. You can now leave a review for the seller.',
      data: await serializeOrder(updated),
    });
  }),
);

export default router;
