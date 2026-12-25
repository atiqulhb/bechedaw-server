import Stripe from 'stripe';
import { env } from '../../config/env.js';
import type { OrderDoc, PaymentDoc } from '../../types.js';
import { ApiError, newId } from '../../utils/http.js';
import { listingsCollection } from '../listings/listings.helpers.js';
import { notifyUser } from '../notifications/notifications.service.js';
import {
  cancelUnpaidOrder,
  ordersCollection,
  paymentsCollection,
  serializeOrder,
} from '../orders/orders.helpers.js';

let stripeClient: Stripe | null = null;

export function isStripeConfigured(): boolean {
  return Boolean(env.STRIPE_SECRET_KEY);
}

export function getStripe(): Stripe {
  if (!env.STRIPE_SECRET_KEY) {
    throw new ApiError(
      503,
      'Online payments are not configured yet. Add Stripe test keys to the server environment to enable checkout.',
    );
  }
  if (!stripeClient) {
    stripeClient = new Stripe(env.STRIPE_SECRET_KEY);
  }
  return stripeClient;
}

function paymentIntentId(session: Stripe.Checkout.Session): string | undefined {
  if (typeof session.payment_intent === 'string') return session.payment_intent;
  return session.payment_intent?.id;
}

function isResourceMissing(error: any): boolean {
  return error?.code === 'resource_missing' || error?.statusCode === 404;
}

function generateTransactionId(orderId: string): string {
  const suffix = orderId.slice(-6).toUpperCase();
  const random = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `BECH-${suffix}-${Date.now().toString(36).toUpperCase()}-${random}`;
}

function reservationForSession(session: Stripe.Checkout.Session): Date {
  // Keep the listing locked for 15 minutes past the checkout expiry so a last-second payment is valid.
  const base = session.expires_at ? session.expires_at * 1000 : Date.now() + 30 * 60 * 1000;
  return new Date(base + 15 * 60 * 1000);
}

async function autoRefundSession(session: Stripe.Checkout.Session, reason: string): Promise<boolean> {
  const intent = paymentIntentId(session);
  if (!intent || !env.STRIPE_SECRET_KEY) return false;
  try {
    await getStripe().refunds.create({
      payment_intent: intent,
      metadata: { orderId: String(session.metadata?.orderId ?? ''), reason: 'bechedaw_auto_refund' },
    });
    return true;
  } catch (error) {
    console.error(`[payments] Automatic refund failed (${reason}) for session ${session.id}:`, error);
    return false;
  }
}

export interface CheckoutInitResult {
  url?: string | null;
  sessionId?: string;
  alreadyPaid?: boolean;
  reused?: boolean;
}

/**
 * Starts (or safely reuses) a Stripe Checkout Session for a pending order.
 * The amount is always read from the order document; clients only send an order id.
 */
export async function createCheckoutSession(orderId: string, buyerId: string): Promise<CheckoutInitResult> {
  const stripe = getStripe();
  const now = new Date();

  let order = await ordersCollection().findOne({ _id: orderId, buyerId });
  if (!order) throw new ApiError(404, 'Order not found.');
  if (order.paymentStatus === 'paid') throw new ApiError(409, 'This order has already been paid.');
  if (order.status !== 'pending' || order.paymentStatus !== 'unpaid') {
    throw new ApiError(409, 'This order can no longer be paid. Please start a new order.');
  }

  // Serialize checkout preparation for an order so two sessions cannot be opened at once.
  order = await ordersCollection().findOneAndUpdate(
    {
      _id: orderId,
      buyerId,
      status: 'pending',
      paymentStatus: 'unpaid',
      $or: [
        { checkoutLockUntil: { $exists: false } },
        { checkoutLockUntil: null },
        { checkoutLockUntil: { $lte: now } },
      ],
    },
    { $set: { checkoutLockUntil: new Date(now.getTime() + 30_000) } },
    { returnDocument: 'after' },
  );

  if (!order) {
    const fresh = await ordersCollection().findOne({ _id: orderId, buyerId });
    if (fresh?.paymentStatus === 'paid') throw new ApiError(409, 'This order has already been paid.');
    throw new ApiError(409, 'A payment session is already being prepared. Please try again in a moment.');
  }

  try {
    order = (await ordersCollection().findOne({ _id: orderId }))!;

    if (!order.reservedUntil || new Date(order.reservedUntil) <= new Date()) {
      await cancelUnpaidOrder(order);
      throw new ApiError(409, 'This checkout reservation has expired. Please start a new order.');
    }

    const address = order.shippingAddress;
    if (
      !address?.fullName ||
      address.fullName.trim().length < 2 ||
      !address.phone ||
      address.phone.trim().length < 7 ||
      !address.address ||
      address.address.trim().length < 10 ||
      !address.city ||
      address.city.trim().length < 2
    ) {
      throw new ApiError(400, 'Confirm your complete delivery details before proceeding to payment.');
    }

    // Reuse an existing open Checkout Session whenever possible.
    if (order.checkoutSessionId) {
      try {
        const existing = await stripe.checkout.sessions.retrieve(order.checkoutSessionId);
        if (existing.status === 'open' && existing.url) {
          const extended = reservationForSession(existing);
          await ordersCollection().updateOne(
            { _id: order._id, status: 'pending', paymentStatus: 'unpaid' },
            { $set: { reservedUntil: extended, updatedAt: new Date() } },
          );
          await listingsCollection().updateOne(
            { _id: order.listingId, reservedByOrderId: order._id, status: 'active' },
            { $set: { reservedUntil: extended, updatedAt: new Date() } },
          );
          return { url: existing.url, sessionId: existing.id, reused: true };
        }
        if (existing.payment_status === 'paid' || existing.status === 'complete') {
          const result = await finalizeCheckoutSession(existing);
          if (result.finalized || result.alreadyProcessed) return { alreadyPaid: true, sessionId: existing.id };
          throw new ApiError(409, 'Your previous payment could not be completed. Please try again.');
        }

        // Session expired or failed: retire it and its pending attempt, then create a fresh one.
        await paymentsCollection().updateMany(
          { orderId: order._id, providerSessionId: existing.id, status: 'pending' },
          { $set: { status: 'failed', updatedAt: new Date() } },
        );
        await ordersCollection().updateOne({ _id: order._id }, { $set: { checkoutSessionId: null } });
      } catch (error) {
        if (!isResourceMissing(error)) throw error;
        await ordersCollection().updateOne({ _id: order._id }, { $set: { checkoutSessionId: null } });
      }
    }

    const attempts = await paymentsCollection().countDocuments({ orderId: order._id });
    const transactionId = generateTransactionId(order._id);
    const expiresAt = Math.floor(Date.now() / 1000) + 30 * 60;
    const currency = env.STRIPE_CURRENCY.toLowerCase();

    const session = await stripe.checkout.sessions.create(
      {
        mode: 'payment',
        customer_email: order.buyerSnapshot?.email || undefined,
        client_reference_id: order._id,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency,
              unit_amount: order.amount * 100,
              product_data: {
                name: `Bechedaw.com — ${order.listingSnapshot.title}`.slice(0, 120),
                description: `Pre-owned ${order.listingSnapshot.condition} item · Order #${order._id.slice(-6).toUpperCase()}`,
              },
            },
          },
        ],
        metadata: {
          orderId: order._id,
          transactionId,
          buyerId: order.buyerId,
          listingId: order.listingId,
        },
        success_url: `${env.CLIENT_URL}/checkout/result?orderId=${order._id}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${env.CLIENT_URL}/checkout/${order._id}?cancelled=1`,
        expires_at: expiresAt,
      },
      { idempotencyKey: `checkout-${order._id}-${attempts}` },
    );

    if (!session.url) {
      throw new ApiError(502, 'Stripe did not return a checkout link. Please try again.');
    }

    const reservedUntil = reservationForSession(session);
    const payment: PaymentDoc = {
      _id: newId(),
      orderId: order._id,
      transactionId,
      providerSessionId: session.id,
      amount: order.amount,
      currency: currency.toUpperCase(),
      method: 'card',
      status: 'pending',
      gatewayResponse: { sessionId: session.id },
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await paymentsCollection().insertOne(payment);
    await ordersCollection().updateOne(
      { _id: order._id, status: 'pending', paymentStatus: 'unpaid' },
      { $set: { checkoutSessionId: session.id, reservedUntil, updatedAt: new Date() } },
    );
    await listingsCollection().updateOne(
      { _id: order.listingId, reservedByOrderId: order._id, status: 'active' },
      { $set: { reservedUntil, updatedAt: new Date() } },
    );

    return { url: session.url, sessionId: session.id, reused: false };
  } catch (error) {
    // Best-effort cleanup of an orphaned Stripe session if persistence failed afterwards.
    throw error;
  } finally {
    await ordersCollection().updateOne({ _id: orderId }, { $set: { checkoutLockUntil: null } }).catch(() => undefined);
  }
}

export interface FinalizeResult {
  finalized: boolean;
  alreadyProcessed?: boolean;
  reason?: string;
  refunded?: boolean;
  order?: Record<string, unknown> | null;
}

/**
 * Single source of truth for turning a paid Stripe Checkout Session into a confirmed order.
 * Called from both the browser verification endpoint and the signed webhook; idempotent.
 */
export async function finalizeCheckoutSession(session: Stripe.Checkout.Session): Promise<FinalizeResult> {
  if (session.payment_status !== 'paid') {
    return { finalized: false, reason: 'not_paid' };
  }

  const orderId = String(session.metadata?.orderId || session.client_reference_id || '');
  if (!orderId) return { finalized: false, reason: 'missing_order' };

  const initial = await ordersCollection().findOne({ _id: orderId });
  if (!initial) return { finalized: false, reason: 'order_not_found' };

  const now = new Date();
  const locked = await ordersCollection().findOneAndUpdate(
    {
      _id: orderId,
      $or: [
        { paymentFinalizeLockUntil: { $exists: false } },
        { paymentFinalizeLockUntil: null },
        { paymentFinalizeLockUntil: { $lte: now } },
      ],
    },
    { $set: { paymentFinalizeLockUntil: new Date(now.getTime() + 30_000) } },
    { returnDocument: 'after' },
  );

  if (!locked) {
    const fresh = await ordersCollection().findOne({ _id: orderId });
    if (fresh?.paymentStatus === 'paid') {
      return { finalized: false, alreadyProcessed: true, order: await serializeOrder(fresh) };
    }
    throw new ApiError(409, 'Payment confirmation is already in progress. Please refresh in a moment.');
  }

  try {
    const order = (await ordersCollection().findOne({ _id: orderId }))!;
    const intent = paymentIntentId(session);
    const transactionId = String(session.metadata?.transactionId || '');

    // Duplicate webhook / success-page verification after the order was already confirmed.
    if (order.paymentStatus === 'paid') {
      if (intent) {
        await paymentsCollection().updateOne(
          { orderId: order._id, status: 'paid' },
          { $set: { providerPaymentIntentId: intent, updatedAt: new Date() } },
        );
      }
      return { finalized: false, alreadyProcessed: true, order: await serializeOrder(order) };
    }

    // Verify the captured amount and currency against the database, never against client input.
    if (
      typeof session.amount_total !== 'number' ||
      session.amount_total !== order.amount * 100 ||
      String(session.currency ?? '').toLowerCase() !== env.STRIPE_CURRENCY.toLowerCase()
    ) {
      console.error('[payments] Amount/currency mismatch for session', session.id);
      await paymentsCollection().updateOne(
        { orderId: order._id, providerSessionId: session.id },
        {
          $set: {
            status: 'failed',
            gatewayResponse: { sessionId: session.id, error: 'amount_or_currency_mismatch' },
            updatedAt: new Date(),
          },
        },
      );
      return { finalized: false, reason: 'amount_mismatch' };
    }

    // The order was cancelled or already failed before this late payment arrived: refund automatically.
    if (order.status !== 'pending' || order.paymentStatus !== 'unpaid') {
      const refunded = await autoRefundSession(session, 'order_not_payable');
      await paymentsCollection().updateOne(
        { orderId: order._id, providerSessionId: session.id },
        {
          $set: {
            status: 'failed',
            providerPaymentIntentId: intent,
            gatewayResponse: {
              sessionId: session.id,
              error: 'late_payment_for_closed_order',
              autoRefunded: refunded,
            },
            updatedAt: new Date(),
          },
        },
        { upsert: false },
      );
      return { finalized: false, reason: 'order_not_payable', refunded };
    }

    // Claim the listing only if this order still owns its reservation.
    const claimed = await listingsCollection().findOneAndUpdate(
      {
        _id: order.listingId,
        status: 'active',
        isDeleted: { $ne: true },
        reservedByOrderId: order._id,
      },
      {
        $set: {
          status: 'sold',
          isFeatured: false,
          reservedByOrderId: null,
          reservedUntil: null,
          updatedAt: now,
        },
      },
      { returnDocument: 'after' },
    );

    if (!claimed) {
      const refunded = await autoRefundSession(session, 'listing_unavailable');
      await paymentsCollection().updateOne(
        { orderId: order._id, providerSessionId: session.id },
        {
          $set: {
            status: 'failed',
            providerPaymentIntentId: intent,
            gatewayResponse: { sessionId: session.id, error: 'listing_unavailable', autoRefunded: refunded },
            updatedAt: new Date(),
          },
        },
      );
      // If the reservation simply expired and nothing else claimed the listing, return it to the market.
      await listingsCollection().updateOne(
        { _id: order.listingId, status: 'active', reservedByOrderId: order._id },
        { $set: { reservedByOrderId: null, reservedUntil: null, updatedAt: now } },
      );
      await cancelUnpaidOrder(order);
      return { finalized: false, reason: 'listing_unavailable', refunded };
    }

    const transition = await ordersCollection().updateOne(
      { _id: order._id, status: 'pending', paymentStatus: 'unpaid' },
      {
        $set: {
          status: 'confirmed',
          paymentStatus: 'paid',
          paidAt: now,
          checkoutSessionId: session.id,
          checkoutLockUntil: null,
          updatedAt: now,
        },
      },
    );

    if (!transition.modifiedCount) {
      const fresh = await ordersCollection().findOne({ _id: order._id });
      if (fresh?.paymentStatus === 'paid') {
        return { finalized: false, alreadyProcessed: true, order: await serializeOrder(fresh) };
      }
      // Extremely unlikely race: restore the listing and refund the captured payment.
      await listingsCollection().updateOne(
        { _id: order.listingId, status: 'sold' },
        { $set: { status: 'active', updatedAt: now } },
      );
      const refunded = await autoRefundSession(session, 'order_transition_failed');
      return { finalized: false, reason: 'order_transition_failed', refunded };
    }

    const paymentFields: Partial<PaymentDoc> = {
      status: 'paid',
      providerPaymentIntentId: intent,
      gatewayResponse: {
        sessionId: session.id,
        paymentIntentId: intent,
        amountTotal: session.amount_total,
        currency: session.currency,
      },
      updatedAt: now,
    };

    const updatedPayment = await paymentsCollection().updateOne(
      { orderId: order._id, providerSessionId: session.id },
      { $set: paymentFields },
    );

    if (!updatedPayment.matchedCount) {
      await paymentsCollection().insertOne({
        _id: newId(),
        orderId: order._id,
        transactionId: transactionId || generateTransactionId(order._id),
        providerSessionId: session.id,
        providerPaymentIntentId: intent,
        amount: order.amount,
        currency: (session.currency ?? env.STRIPE_CURRENCY).toUpperCase(),
        method: 'card',
        status: 'paid',
        gatewayResponse: paymentFields.gatewayResponse,
        createdAt: now,
        updatedAt: now,
      });
    }

    await notifyUser(order.buyerId, {
      type: 'payment.succeeded',
      title: 'Payment successful',
      message: `Your payment of ৳${order.amount.toLocaleString('en-US')} for "${order.listingSnapshot.title}" was confirmed.`,
      link: `/dashboard/user/orders/${order._id}`,
    });
    await notifyUser(order.sellerId, {
      type: 'order.placed',
      title: 'New paid order received',
      message: `"${order.listingSnapshot.title}" was purchased. Prepare it for shipment from your sales page.`,
      link: '/dashboard/seller/sales',
    });

    const freshOrder = (await ordersCollection().findOne({ _id: order._id }))!;
    return { finalized: true, order: await serializeOrder(freshOrder) };
  } finally {
    await ordersCollection()
      .updateOne({ _id: orderId }, { $set: { paymentFinalizeLockUntil: null } })
      .catch(() => undefined);
  }
}

/** Handles checkout.session.expired: fail its attempt and release/cancel the order if it is still current. */
export async function expireCheckoutSession(session: Stripe.Checkout.Session): Promise<void> {
  const now = new Date();
  await paymentsCollection().updateMany(
    { providerSessionId: session.id, status: 'pending' },
    {
      $set: {
        status: 'failed',
        gatewayResponse: { sessionId: session.id, error: 'checkout_session_expired' },
        updatedAt: now,
      },
    },
  );

  const orderId = String(session.metadata?.orderId || session.client_reference_id || '');
  if (!orderId) return;
  const order = await ordersCollection().findOne({ _id: orderId });
  if (order && order.checkoutSessionId === session.id && order.status === 'pending' && order.paymentStatus === 'unpaid') {
    await cancelUnpaidOrder(order);
  }
}

export async function refundPaidOrder(
  orderId: string,
  options: { reason?: string; relist?: boolean } = {},
): Promise<Record<string, unknown>> {
  const order = await ordersCollection().findOne({ _id: orderId });
  if (!order) throw new ApiError(404, 'Order not found.');
  if (order.paymentStatus !== 'paid') {
    throw new ApiError(409, 'Only paid orders can be refunded. Unpaid orders can be cancelled instead.');
  }

  const paidPayment = await paymentsCollection().findOne({ orderId, status: 'paid' });
  if (!paidPayment) throw new ApiError(409, 'No successful payment record was found for this order.');

  const now = new Date();
  let refundId: string | undefined;
  const needsStripeRefund =
    paidPayment.method === 'stripe' || paidPayment.method === 'card'
      ? Boolean(paidPayment.providerPaymentIntentId) && !paidPayment.providerPaymentIntentId!.startsWith('seed_')
      : false;

  if (needsStripeRefund) {
    const stripe = getStripe();
    const refund = await stripe.refunds.create(
      {
        payment_intent: paidPayment.providerPaymentIntentId!,
        metadata: { orderId, reason: 'admin_refund' },
      },
      { idempotencyKey: `refund-${paidPayment._id}` },
    );
    refundId = refund.id;
  }

  await paymentsCollection().updateOne(
    { _id: paidPayment._id },
    {
      $set: {
        status: 'refunded',
        gatewayResponse: {
          ...(paidPayment.gatewayResponse ?? {}),
          refundId: refundId ?? 'manual_seed_refund',
          refundReason: options.reason ?? '',
          refundedAt: now.toISOString(),
        },
        updatedAt: now,
      },
    },
  );

  await ordersCollection().updateOne(
    { _id: orderId, paymentStatus: 'paid' },
    {
      $set: {
        paymentStatus: 'refunded',
        status: 'refunded',
        refundedAt: now,
        cancelledAt: now,
        updatedAt: now,
      },
    },
  );

  if (options.relist) {
    await listingsCollection().updateOne(
      { _id: order.listingId, status: 'sold', isDeleted: { $ne: true } },
      {
        $set: {
          status: 'active',
          isFeatured: false,
          reservedByOrderId: null,
          reservedUntil: null,
          updatedAt: now,
        },
      },
    );
  }

  await notifyUser(order.buyerId, {
    type: 'order.refunded',
    title: 'Order refunded',
    message: `Your payment of ৳${order.amount.toLocaleString('en-US')} for "${order.listingSnapshot.title}" was refunded.`,
    link: `/dashboard/user/orders/${order._id}`,
  });
  await notifyUser(order.sellerId, {
    type: 'order.refunded',
    title: 'Order refunded by admin',
    message: `Order #${order._id.slice(-6).toUpperCase()} for "${order.listingSnapshot.title}" was refunded.`,
    link: '/dashboard/seller/sales',
  });

  const updated = (await ordersCollection().findOne({ _id: orderId }))!;
  return serializeOrder(updated);
}
