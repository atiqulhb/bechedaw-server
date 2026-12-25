# Bechedaw.com — Server (Express + MongoDB)

REST API for **Bechedaw.com**, a full-stack role-based community marketplace for buying and selling pre-owned goods. Built with Express 5, TypeScript, MongoDB, BetterAuth JWT/JWKS verification, Stripe Checkout, Cloudinary uploads, and Google Gemini AI.

- **Live Client URL:** `https://your-live-client-url.example` *(replace after deployment)*
- **Live API URL:** `https://your-live-server-url.example/api` *(replace after deployment)*
- **Client Repository:** `https://github.com/atiqulhb/bechedaw-client`
- **Server Repository:** `https://github.com/atiqulhb/bechedaw-server`

## Key Features

- **BetterAuth JWT Verification & RBAC:** Verifies JWTs via JWKS with `jose`, performs fresh user/ban lookups from MongoDB, and strictly isolates `admin`, `seller` (approved only), and `user` routes.
- **Modular Express Architecture:** Separate modules for categories, listings, seller listings, admin moderation, orders, sales, Stripe payments, reviews, seller applications, uploads, users, profile management, wishlist, notifications, contact messages, analytics, and the AI assistant.
- **MongoDB Aggregation Analytics:** Server-side pipelines (`$match`, `$group`, `$project`, `$lookup`, `$sort`) powering Buyer, Seller, and Admin dashboard stats and monthly trends.
- **Advanced Search & Pagination:** Backend MongoDB query filters for text search, category, price range, condition, location, sorting, and pagination.
- **Atomic Buy Now & Stripe Verification:** Prevents race conditions with 20-minute reservations, retrieves prices solely from the database, verifies Stripe webhooks/checkout sessions server-side, prevents duplicate payments, and supports admin refunds.
- **Grounded AI Shopping Assistant:** Queries real active listings from MongoDB before calling Google Gemini so the assistant never invents items, prices, or availability.
- **Profile Management API:** `GET /api/users/me` and `PATCH /api/users/me` with strict field allowlisting so users/sellers can update their profiles without touching protected role fields.
- **Production Hardening:** Helmet headers, strict CORS origin checking, rate limiting, Zod request validation, central error handling, and graceful shutdown.

## Test Credentials (Seeded Data)

Configured in `.env.example` (used by `npm run seed`):

| Role | Email | Password |
| --- | --- | --- |
| **Admin** | `admin@bechedaw.com` | `Admin@1234` |
| **Approved Seller** | `seller@bechedaw.com` | `Seller@1234` |
| **Buyer (User)** | `buyer@bechedaw.com` | `Buyer@1234` |
| **Pending Seller** | `pending@bechedaw.com` | `Pending@1234` |

## Environment Variables

Copy `.env.example` to `.env` and fill in your credentials:

```env
NODE_ENV=development
PORT=5000
CLIENT_URL=http://localhost:3000

MONGODB_URI=mongodb://127.0.0.1:27017/bechedaw
BETTER_AUTH_URL=http://localhost:3000

STRIPE_SECRET_KEY=sk_test_replace_me
STRIPE_WEBHOOK_SECRET=whsec_replace_me
STRIPE_CURRENCY=bdt

GEMINI_API_KEY=replace_me
GEMINI_MODEL=gemini-3.5-flash-lite

CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
```

## Scripts

```bash
npm install
npm run dev        # Run with tsx watch
npm run typecheck  # Type-check with tsc --noEmit
npm run build      # Compile to dist/
npm start          # Run compiled production server
npm run seed       # Seed realistic demo data (requires client running for BetterAuth signup)
```

## Main API Routes

- `GET /api/health` — API & integration health check
- `GET /api/categories` — Active categories with listing counts
- `GET /api/listings`, `GET /api/listings/featured`, `GET /api/listings/:id` — Public marketplace browse & details
- `GET /api/testimonials` — Public verified reviews
- `POST /api/contact` — Contact form submission
- `POST /api/assistant/chat` — Rate-limited grounded Gemini shopping assistant
- `GET|PATCH /api/users/me` — Authenticated profile management
- `GET|POST /api/orders`, `PATCH /api/orders/:id/shipping`, `POST /api/orders/:id/cancel|deliver` — Buyer order lifecycle
- `POST /api/payments/checkout`, `POST /api/payments/verify`, `POST /api/payments/webhook` — Stripe payments
- `GET|POST /api/reviews`, `GET|POST /api/wishlist`, `GET|PATCH /api/notifications` — Reviews, wishlist & notifications
- `GET|POST /api/seller-applications`, `POST /api/uploads/image|document` — Verification & media uploads
- `/api/seller/listings`, `/api/seller/sales` — Approved seller inventory & fulfilment
- `/api/dashboard/user|seller|admin` — MongoDB aggregation analytics
- `/api/admin/categories|listings|seller-applications|users|sellers|orders|transactions|reviews` — Admin console APIs

## NPM Packages Used

**Dependencies**
- `express` — REST API server
- `mongodb` — Native MongoDB driver & aggregation pipelines
- `jose` — BetterAuth JWKS/JWT verification
- `@google/genai` — Google Gemini API SDK
- `stripe` — Stripe Checkout, verification, webhooks & refunds
- `cloudinary` & `multer` — Image and private document uploads
- `zod` — Request validation
- `cors`, `helmet`, `express-rate-limit`, `dotenv` — Security & configuration

**Dev Dependencies**
- `typescript`, `tsx`, `@types/express`, `@types/cors`, `@types/multer`, `@types/node`, `mongodb-memory-server`
