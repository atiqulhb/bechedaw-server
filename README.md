# Bechedaw.com — Server (Express + MongoDB)

REST API for **Bechedaw.com**, a full-stack role-based community marketplace for buying and selling pre-owned goods. Built with Express 5, TypeScript, MongoDB, BetterAuth JWT/JWKS verification, Stripe Checkout, Cloudinary uploads, and Google Gemini AI.

- **Live Client URL:** https://bechedaw-client-gray.vercel.app
- **Live API URL:** https://api.bechedaw.atiqulhb.com/api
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
PORT=5050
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

## Production Deployment (VPS + Nginx + PM2)

The live API runs on an Ubuntu VPS behind Nginx with a Let's Encrypt certificate:

- **API URL:** https://api.bechedaw.atiqulhb.com/api
- **Reverse proxy:** Nginx `api.bechedaw.atiqulhb.com` → `http://127.0.0.1:5050` (HTTPS managed by Certbot)

Production `.env` on the VPS:

```env
NODE_ENV=production
PORT=5050
CLIENT_URL=https://bechedaw-client-gray.vercel.app
BETTER_AUTH_URL=https://bechedaw-client-gray.vercel.app

MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/bechedaw

STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_CURRENCY=bdt

GEMINI_API_KEY=...
GEMINI_MODEL=gemini-3.5-flash-lite

CLOUDINARY_CLOUD_NAME=<cloud-name>
CLOUDINARY_API_KEY=<api-key>
CLOUDINARY_API_SECRET=<api-secret>
```

- `CLIENT_URL` must exactly match the browser origin of the deployed Next.js client (no trailing slash); production CORS only allows this origin.
- `BETTER_AUTH_URL` is the deployed Next.js URL. The API verifies Bearer JWTs against `${BETTER_AUTH_URL}/api/auth/jwks`, and checks the token's issuer/audience against the same URL.
- Keep `NODE_ENV=production` on the server (the localhost/127.0.0.1 CORS helper only applies outside production).
- Never commit `.env`; restrict it with `chmod 600 .env`.

Build and run the compiled server with PM2 (not `npm run dev` / `tsx watch`):

```bash
cd ~/bechedaw/bechedaw-server
npm ci
npm run build                      # compiles to dist/
pm2 start dist/server.js --name bechedaw-server --cwd ~/bechedaw/bechedaw-server --time
pm2 save
pm2 startup                        # run the command it prints to persist across reboots
```

> `dotenv` loads `.env` from the process working directory, so start PM2 from the project folder or pass `--cwd`. After editing `.env`, run `pm2 restart bechedaw-server --update-env`.

Nginx site (`/etc/nginx/sites-enabled/bechedaw-server`):

```nginx
server {
    server_name api.bechedaw.atiqulhb.com;

    location / {
        proxy_pass http://127.0.0.1:5050;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    listen 443 ssl; # managed by Certbot
    ssl_certificate /etc/letsencrypt/live/api.bechedaw.atiqulhb.com/fullchain.pem; # managed by Certbot
    ssl_certificate_key /etc/letsencrypt/live/api.bechedaw.atiqulhb.com/privkey.pem; # managed by Certbot
    include /etc/letsencrypt/options-ssl-nginx.conf; # managed by Certbot
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem; # managed by Certbot
}

server {
    if ($host = api.bechedaw.atiqulhb.com) {
        return 301 https://$host$request_uri;
    }

    listen 80;
    server_name api.bechedaw.atiqulhb.com;
    return 404; # managed by Certbot
}
```

### Integration notes

- **MongoDB Atlas:** allow both the VPS IP and Vercel in **Network Access** — Express connects from the VPS while BetterAuth connects from Vercel. Atlas rejects non-whitelisted IPs with `tlsv1 alert internal error`.
- **Stripe webhook:** create a webhook endpoint at `https://api.bechedaw.atiqulhb.com/api/payments/webhook` for the events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, and `checkout.session.async_payment_failed`; put its signing secret in `STRIPE_WEBHOOK_SECRET` and restart PM2. Checkout confirmation also works without the webhook via `POST /api/payments/verify` when the buyer returns from Stripe.
- **Cloudinary (file uploads):** set all three Cloudinary variables (from Cloudinary Console → Settings → API Keys) to enable uploads for listing photos, profile photos, and seller NID documents. The API key and API secret are different values — if the secret is wrong, Cloudinary rejects uploads and the API returns `502`. Listing photos are stored under `bechedaw/listings` (public), profile photos under `bechedaw/profiles` (public), and seller NID/supporting documents under `bechedaw/private/documents` (authenticated/private; only admins receive a 5-minute signed URL through `GET /api/admin/seller-applications/:id/document`). Without the variables, upload endpoints return `503` and the UI falls back to pasting an `https://` URL. After changing `.env`, restart PM2 (`pm2 restart bechedaw-server --update-env`) and confirm `"uploadsConfigured": true` in `GET /api/health`.
- **Health check:** `GET https://api.bechedaw.atiqulhb.com/api/health` reports whether Stripe, Gemini, and Cloudinary are configured.

## Main API Routes

- `GET /api/health` — API & integration health check
- `GET /api/categories` — Active categories with listing counts
- `GET /api/listings`, `GET /api/listings/featured`, `GET /api/listings/:id` — Public marketplace browse & details
- `GET /api/testimonials` — Public verified reviews
- `POST /api/contact` — Contact form submission
- `POST /api/assistant/chat` — Rate-limited grounded Gemini shopping assistant
- `GET|PATCH /api/users/me` — Authenticated profile management
- `GET|POST /api/orders`, `GET /api/orders/:id`, `PATCH /api/orders/:id/shipping`, `POST /api/orders/:id/cancel|deliver` — Buyer order lifecycle
- `POST /api/payments/checkout-session`, `POST /api/payments/verify`, `POST /api/payments/webhook` — Stripe payments
- `GET /api/reviews/me`, `POST /api/reviews`, `GET /api/wishlist`, `GET /api/wishlist/ids`, `POST /api/wishlist/:listingId` (toggle), `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all` — Reviews, wishlist & notifications
- `GET|POST /api/seller-applications`, `GET /api/seller-applications/me`, `POST /api/uploads/image|document` — Verification & media uploads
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
