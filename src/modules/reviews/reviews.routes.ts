import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/auth.js';
import type { ReviewDoc } from '../../types.js';
import { ApiError, asyncHandler, isValidId, newId } from '../../utils/http.js';
import { notifyUser } from '../notifications/notifications.service.js';
import { ordersCollection, reviewsCollection, serializeOrder } from '../orders/orders.helpers.js';
import { findUsersByIds, getUserId } from '../users/user.repository.js';

/* ------------------------------- Public routes ------------------------------ */
export const publicReviewsRouter = Router();

publicReviewsRouter.get(
  '/testimonials',
  asyncHandler(async (_req, res) => {
    const reviews = await reviewsCollection()
      .find({ rating: { $gte: 4 } })
      .sort({ createdAt: -1 })
      .limit(40)
      .toArray();

    const users = await findUsersByIds(reviews.map((review) => review.reviewerId));
    const orders = await ordersCollection()
      .find({ _id: { $in: reviews.map((review) => review.orderId) } })
      .toArray();
    const orderMap = new Map(orders.map((order) => [order._id, order]));

    const seen = new Set<string>();
    const testimonials = reviews
      .map((review) => {
        const reviewer = users.get(review.reviewerId);
        const order = orderMap.get(review.orderId);
        if (!reviewer || !order) return null;
        return {
          id: review._id,
          rating: review.rating,
          comment: review.comment,
          createdAt: review.createdAt,
          reviewer: {
            name: reviewer.name,
            image: reviewer.image ?? null,
            location: order.listingSnapshot.location,
          },
          listingTitle: order.listingSnapshot.title,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item && item.comment.trim().length >= 12))
      .filter((item) => {
        const key = `${item.reviewer.name}|${item.comment}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 6);

    res.json({ success: true, data: testimonials });
  }),
);

/* -------------------------------- Buyer routes ------------------------------ */
export const reviewsRouter = Router();
reviewsRouter.use(authenticate);

const reviewSchema = z.object({
  orderId: z.string().trim().min(1, 'Order is required'),
  rating: z.coerce.number().int().min(1, 'Rating must be between 1 and 5').max(5, 'Rating must be between 1 and 5'),
  comment: z.string().trim().min(3, 'Write at least 3 characters').max(1000, 'Review is too long'),
});

reviewsRouter.get(
  '/me',
  asyncHandler(async (req, res) => {
    const reviews = await reviewsCollection()
      .find({ reviewerId: req.auth!.userId })
      .sort({ createdAt: -1 })
      .toArray();
    const orders = await ordersCollection()
      .find({ _id: { $in: reviews.map((review) => review.orderId) } })
      .toArray();
    const orderMap = new Map(orders.map((order) => [order._id, order]));
    const sellers = await findUsersByIds(reviews.map((review) => review.sellerId));

    res.json({
      success: true,
      data: reviews.map((review) => {
        const order = orderMap.get(review.orderId);
        const seller = sellers.get(review.sellerId);
        return {
          id: review._id,
          orderId: review.orderId,
          listingId: review.listingId,
          sellerId: review.sellerId,
          rating: review.rating,
          comment: review.comment,
          createdAt: review.createdAt,
          listing: order
            ? { id: order.listingId, ...order.listingSnapshot }
            : { id: review.listingId, title: 'Listing unavailable', image: '' },
          seller: {
            id: review.sellerId,
            name: seller?.name ?? 'Seller',
            businessName: seller?.businessName ?? '',
            image: seller?.image ?? null,
          },
        };
      }),
    });
  }),
);

reviewsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = reviewSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(
        400,
        'Please check the highlighted fields.',
        parsed.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
      );
    }
    const { orderId, rating, comment } = parsed.data;
    if (!isValidId(orderId)) throw new ApiError(404, 'Order not found.');

    const order = await ordersCollection().findOne({ _id: orderId, buyerId: req.auth!.userId });
    if (!order) throw new ApiError(404, 'Order not found.');
    if (order.status !== 'delivered') {
      throw new ApiError(409, 'You can only review an order after it has been marked as delivered.');
    }

    const existing = await reviewsCollection().findOne({ orderId });
    if (existing) throw new ApiError(409, 'You have already reviewed this order.');

    const now = new Date();
    const review: ReviewDoc = {
      _id: newId(),
      orderId,
      reviewerId: req.auth!.userId,
      sellerId: order.sellerId,
      listingId: order.listingId,
      rating,
      comment,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await reviewsCollection().insertOne(review);
    } catch (error: any) {
      if (error?.code === 11000) throw new ApiError(409, 'You have already reviewed this order.');
      throw error;
    }

    await notifyUser(order.sellerId, {
      type: 'review.received',
      title: `New ${rating}-star review`,
      message: `${req.user!.name} left feedback on "${order.listingSnapshot.title}".`,
      link: '/dashboard/seller',
    });

    const orderDto = await serializeOrder(order);
    res.status(201).json({
      success: true,
      message: 'Thank you! Your review helps the community shop with confidence.',
      data: { ...review, id: review._id, order: orderDto },
    });
  }),
);

/* -------------------------------- Admin routes ------------------------------ */
export const adminReviewsRouter = Router();

adminReviewsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 50);
    const q = String(req.query.q ?? '').trim();
    const rating = Number(req.query.rating);

    const match: Record<string, unknown> = {};
    if (Number.isFinite(rating) && rating >= 1 && rating <= 5) match.rating = rating;

    const total = await reviewsCollection().countDocuments(match);
    const reviews = await reviewsCollection()
      .find(match)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray();

    const [users, orders] = await Promise.all([
      findUsersByIds(reviews.flatMap((review) => [review.reviewerId, review.sellerId])),
      ordersCollection()
        .find({ _id: { $in: reviews.map((review) => review.orderId) } })
        .toArray(),
    ]);
    const orderMap = new Map(orders.map((order) => [order._id, order]));

    let items = reviews.map((review) => {
      const reviewer = users.get(review.reviewerId);
      const seller = users.get(review.sellerId);
      const order = orderMap.get(review.orderId);
      const reviewerId = getUserId(reviewer);
      const sellerId = getUserId(seller);
      return {
        id: review._id,
        orderId: review.orderId,
        listingId: review.listingId,
        rating: review.rating,
        comment: review.comment,
        createdAt: review.createdAt,
        listingTitle: order?.listingSnapshot.title ?? 'Listing unavailable',
        reviewer: { id: reviewerId, name: reviewer?.name ?? 'Deleted user', email: reviewer?.email ?? '' },
        seller: { id: sellerId, name: seller?.name ?? 'Deleted seller', email: seller?.email ?? '' },
      };
    });

    if (q) {
      const lower = q.toLowerCase();
      items = items.filter(
        (item) =>
          item.comment.toLowerCase().includes(lower) ||
          item.listingTitle.toLowerCase().includes(lower) ||
          item.reviewer.name.toLowerCase().includes(lower) ||
          item.seller.name.toLowerCase().includes(lower),
      );
    }

    res.json({
      success: true,
      data: {
        items,
        pagination: {
          total: q ? items.length : total,
          page,
          limit,
          totalPages: Math.max(1, Math.ceil((q ? items.length : total) / limit)),
          hasNextPage: page * limit < (q ? items.length : total),
          hasPrevPage: page > 1,
        },
      },
    });
  }),
);

adminReviewsRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    if (!isValidId(String(req.params.id))) throw new ApiError(404, 'Review not found.');
    const result = await reviewsCollection().deleteOne({ _id: String(req.params.id) });
    if (!result.deletedCount) throw new ApiError(404, 'Review not found.');
    res.json({ success: true, message: 'Review removed from the platform.' });
  }),
);
