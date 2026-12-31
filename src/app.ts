import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { env } from './config/env.js';
import { authenticate, requireRole } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { adminCategoriesRouter, publicCategoriesRouter } from './modules/categories/categories.routes.js';
import { dashboardRouter } from './modules/analytics/analytics.routes.js';
import assistantRouter from './modules/assistant/assistant.routes.js';
import contactRouter from './modules/contact/contact.routes.js';
import adminListingsRouter from './modules/listings/admin-listings.routes.js';
import { publicListingsRouter } from './modules/listings/listings.controllers.js';
import sellerListingsRouter from './modules/listings/seller-listings.routes.js';
import notificationsRouter from './modules/notifications/notifications.routes.js';
import { adminOrdersRouter, adminTransactionsRouter } from './modules/orders/admin-orders.routes.js';
import ordersRouter from './modules/orders/orders.routes.js';
import sellerSalesRouter from './modules/orders/seller-sales.routes.js';
import paymentsRouter, { stripeWebhookHandler } from './modules/payments/payments.routes.js';
import { adminReviewsRouter, publicReviewsRouter, reviewsRouter } from './modules/reviews/reviews.routes.js';
import {
  adminSellerApplicationsRouter,
  sellerApplicationsRouter,
} from './modules/seller-applications/seller-applications.routes.js';
import uploadsRouter from './modules/uploads/uploads.routes.js';
import adminSellersRouter from './modules/users/admin-sellers.routes.js';
import adminUsersRouter from './modules/users/admin-users.routes.js';
import profileRouter from './modules/users/profile.routes.js';
import wishlistRouter from './modules/wishlist/wishlist.routes.js';
import { ApiError } from './utils/http.js';

/** Browser calls from 127.0.0.1 and localhost are the same dev machine; allow both locally. */
function getAllowedOrigins(): Set<string> {
  const allowed = new Set([env.CLIENT_URL]);
  if (env.NODE_ENV === 'production') return allowed;
  try {
    const url = new URL(env.CLIENT_URL);
    const loopback = new Set(['localhost', '127.0.0.1']);
    if (loopback.has(url.hostname)) {
      for (const host of loopback) allowed.add(`${url.protocol}//${host}${url.port ? `:${url.port}` : ''}`);
    }
  } catch {
    // env validation already guarantees CLIENT_URL is a valid URL
  }
  return allowed;
}

export function createApp() {
  const app = express();
  const allowedOrigins = getAllowedOrigins();

  // Behind Nginx on the VPS; required for correct client IPs and rate limiting.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(
    cors({
      origin(origin, callback) {
        // Allow same-origin/server-to-server calls (no Origin header) and the configured client.
        if (!origin || allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        callback(new ApiError(403, 'This origin is not allowed to access the API.'));
      },
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      credentials: false,
      maxAge: 86400,
    }),
  );

  // Stripe webhook must receive the raw, unparsed body for signature verification.
  app.post(
    '/api/payments/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    stripeWebhookHandler,
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 900,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { success: false, message: 'Too many requests. Please slow down and try again shortly.' },
  });
  app.use('/api', apiLimiter);

  app.get('/api/health', (_req, res) => {
    res.json({
      success: true,
      message: 'Bechedaw API is running.',
      data: {
        status: 'ok',
        environment: env.NODE_ENV,
        paymentsConfigured: Boolean(env.STRIPE_SECRET_KEY),
        assistantConfigured: Boolean(env.GEMINI_API_KEY),
        uploadsConfigured: Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET),
        time: new Date().toISOString(),
      },
    });
  });

  // Public marketplace
  app.use('/api/categories', publicCategoriesRouter);
  app.use('/api/listings', publicListingsRouter);
  app.use('/api/testimonials', publicReviewsRouter);
  app.use('/api/contact', rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 8,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { success: false, message: 'Too many messages sent. Please try again in a few minutes.' },
  }), contactRouter);

  // AI shopping assistant (public, tightly rate-limited because it uses a paid/quota API)
  app.use(
    '/api/assistant',
    rateLimit({
      windowMs: 10 * 60 * 1000,
      limit: 25,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { success: false, message: 'You have reached the assistant limit for now. Please try again in a few minutes.' },
    }),
    assistantRouter,
  );

  // Signed-in marketplace features
  app.use('/api/users', profileRouter);
  app.use('/api/orders', ordersRouter);
  app.use('/api/payments', paymentsRouter);
  app.use('/api/reviews', reviewsRouter);
  app.use('/api/wishlist', wishlistRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/seller-applications', sellerApplicationsRouter);
  app.use('/api/uploads', uploadsRouter);
  app.use('/api/seller/listings', sellerListingsRouter);
  app.use('/api/seller/sales', sellerSalesRouter);
  app.use('/api/dashboard', dashboardRouter);

  // Admin
  app.use('/api/admin/categories', adminCategoriesRouter);
  app.use('/api/admin/listings', adminListingsRouter);
  app.use('/api/admin/seller-applications', adminSellerApplicationsRouter);
  app.use('/api/admin/users', adminUsersRouter);
  app.use('/api/admin/sellers', adminSellersRouter);
  app.use('/api/admin/orders', adminOrdersRouter);
  app.use('/api/admin/transactions', adminTransactionsRouter);
  app.use('/api/admin/reviews', authenticate, requireRole('admin'), adminReviewsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
