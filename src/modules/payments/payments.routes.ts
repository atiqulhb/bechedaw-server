import { Request, Response, Router } from 'express';
import Stripe from 'stripe';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { ApiError, asyncHandler } from '../../utils/http.js';
import { ordersCollection, serializeOrder } from '../orders/orders.helpers.js';
import {
  createCheckoutSession,
  expireCheckoutSession,
  finalizeCheckoutSession,
  getStripe,
} from './payments.service.js';

const router = Router();
router.use(authenticate, requireRole('user', 'seller'));

const checkoutSchema = z.object({ orderId: z.string().min(1) });
const verifySchema = z.object({ sessionId: z.string().min(3) });

router.post(
  '/checkout-session',
  asyncHandler(async (req, res) => {
    const parsed = checkoutSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, 'An order is required to start payment.');
    const result = await createCheckoutSession(parsed.data.orderId, req.auth!.userId);
    res.json({ success: true, data: result });
  }),
);

router.post(
  '/verify',
  asyncHandler(async (req, res) => {
    const parsed = verifySchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, 'A checkout session is required.');

    const stripe = getStripe();
    let session: Stripe.Checkout.Session;
    try {
      session = await stripe.checkout.sessions.retrieve(parsed.data.sessionId);
    } catch (error: any) {
      if (error?.code === 'resource_missing' || error?.statusCode === 404) {
        throw new ApiError(404, 'Payment session not found.');
      }
      throw new ApiError(502, 'Could not reach Stripe to verify this payment. Please try again.');
    }

    const orderId = String(session.metadata?.orderId || session.client_reference_id || '');
    const order = orderId ? await ordersCollection().findOne({ _id: orderId }) : null;
    if (!order || order.buyerId !== req.auth!.userId) {
      throw new ApiError(404, 'Payment session not found for this account.');
    }

    if (session.payment_status === 'paid') {
      try {
        const result = await finalizeCheckoutSession(session);
        if (result.order) {
          res.json({ success: true, data: result.order });
          return;
        }
        if (result.reason === 'order_not_payable' && result.refunded) {
          throw new ApiError(409, 'This order was already closed. The payment was automatically refunded.');
        }
        if (result.reason === 'listing_unavailable') {
          throw new ApiError(
            409,
            result.refunded
              ? 'The item is no longer available. Your payment was automatically refunded.'
              : 'The item is no longer available. Please contact support about your payment.',
          );
        }
        if (result.reason === 'amount_mismatch') {
          throw new ApiError(409, 'Payment verification failed because the amount did not match the order.');
        }
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.statusCode === 409 && error.message.includes('already in progress')) {
            const fresh = await ordersCollection().findOne({ _id: order._id });
            res.status(202).json({
              success: true,
              message: 'Payment is being confirmed. Refresh in a moment.',
              data: fresh ? await serializeOrder(fresh) : null,
            });
            return;
          }
          throw error;
        }
        throw error;
      }
    }

    const fresh = (await ordersCollection().findOne({ _id: order._id }))!;
    res.json({ success: true, data: await serializeOrder(fresh) });
  }),
);

/** Stripe webhook handler. Must be mounted before express.json with a raw body parser. */
export async function stripeWebhookHandler(req: Request, res: Response) {
  if (!env.STRIPE_WEBHOOK_SECRET) {
    res.status(503).json({ success: false, message: 'Stripe webhook secret is not configured.' });
    return;
  }

  const signature = req.headers['stripe-signature'];
  if (!signature || typeof signature !== 'string') {
    res.status(400).json({ success: false, message: 'Missing Stripe signature.' });
    return;
  }

  let event: Stripe.Event;
  try {
    const stripe = getStripe();
    event = stripe.webhooks.constructEvent(req.body, signature, env.STRIPE_WEBHOOK_SECRET);
  } catch (error) {
    console.error('[stripe-webhook] Signature verification failed:', error);
    res.status(400).json({ success: false, message: 'Invalid Stripe webhook signature.' });
    return;
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.payment_status === 'paid') {
          await finalizeCheckoutSession(session);
        }
        break;
      }
      case 'checkout.session.expired':
      case 'checkout.session.async_payment_failed': {
        const session = event.data.object as Stripe.Checkout.Session;
        await expireCheckoutSession(session);
        break;
      }
      default:
        break;
    }
    res.json({ received: true });
  } catch (error) {
    console.error(`[stripe-webhook] Failed to process ${event.type}:`, error);
    // Non-2xx tells Stripe to retry. All handlers are idempotent.
    res.status(500).json({ success: false, message: 'Webhook processing failed.' });
  }
}

export default router;
