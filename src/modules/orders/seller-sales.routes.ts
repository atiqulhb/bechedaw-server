import { Router } from 'express';
import { authenticate, requireApprovedSeller } from '../../middleware/auth.js';
import { ApiError, asyncHandler, isValidId } from '../../utils/http.js';
import { notifyUser } from '../notifications/notifications.service.js';
import { ordersCollection, serializeOrder, serializeOrders } from './orders.helpers.js';

const router = Router();
router.use(authenticate, requireApprovedSeller);

async function findSellerOrder(id: string, sellerId: string) {
  if (!isValidId(id)) throw new ApiError(404, 'Order not found.');
  const order = await ordersCollection().findOne({ _id: id, sellerId });
  if (!order) throw new ApiError(404, 'Order not found.');
  return order;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const orders = await ordersCollection()
      .find({ sellerId: req.auth!.userId })
      .sort({ createdAt: -1 })
      .toArray();
    res.json({ success: true, data: await serializeOrders(orders) });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const order = await findSellerOrder(String(req.params.id), req.auth!.userId);
    res.json({ success: true, data: await serializeOrder(order) });
  }),
);

router.patch(
  '/:id/ship',
  asyncHandler(async (req, res) => {
    const order = await findSellerOrder(String(req.params.id), req.auth!.userId);
    if (order.status !== 'confirmed' || order.paymentStatus !== 'paid') {
      throw new ApiError(409, 'Only paid and confirmed orders can be marked as shipped.');
    }

    const now = new Date();
    const result = await ordersCollection().updateOne(
      { _id: order._id, status: 'confirmed', paymentStatus: 'paid' },
      { $set: { status: 'shipped', shippedAt: now, updatedAt: now } },
    );
    if (!result.modifiedCount) throw new ApiError(409, 'Order status changed. Please refresh and try again.');

    await notifyUser(order.buyerId, {
      type: 'order.shipped',
      title: 'Your order is on the way',
      message: `"${order.listingSnapshot.title}" was marked as shipped. Confirm delivery once you receive it.`,
      link: `/dashboard/user/orders/${order._id}`,
    });

    const updated = (await ordersCollection().findOne({ _id: order._id }))!;
    res.json({ success: true, message: 'Order marked as shipped. The buyer has been notified.', data: await serializeOrder(updated) });
  }),
);

router.patch(
  '/:id/deliver',
  asyncHandler(async (req, res) => {
    const order = await findSellerOrder(String(req.params.id), req.auth!.userId);
    if (order.status === 'delivered') {
      res.json({ success: true, message: 'Order is already delivered.', data: await serializeOrder(order) });
      return;
    }
    if (order.status !== 'shipped') {
      throw new ApiError(409, 'Mark the order as shipped before marking it delivered.');
    }

    const now = new Date();
    const result = await ordersCollection().updateOne(
      { _id: order._id, status: 'shipped' },
      { $set: { status: 'delivered', deliveredAt: now, updatedAt: now } },
    );
    if (!result.modifiedCount) throw new ApiError(409, 'Order status changed. Please refresh and try again.');

    await notifyUser(order.buyerId, {
      type: 'order.delivered',
      title: 'Order marked as delivered',
      message: `The seller marked "${order.listingSnapshot.title}" as delivered. You can now leave a review.`,
      link: `/dashboard/user/orders/${order._id}`,
    });

    const updated = (await ordersCollection().findOne({ _id: order._id }))!;
    res.json({ success: true, message: 'Order marked as delivered.', data: await serializeOrder(updated) });
  }),
);

export default router;
