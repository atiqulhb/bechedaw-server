import { NextFunction, Request, Response } from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { env } from '../config/env.js';
import { getUserId, findUserById } from '../modules/users/user.repository.js';
import type { Role } from '../types.js';
import { ApiError } from '../utils/http.js';

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function getJwks() {
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`${env.BETTER_AUTH_URL}/api/auth/jwks`));
  }
  return jwks;
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token || null;
}

async function verifyAndLoad(req: Request, required: boolean): Promise<void> {
  const token = extractBearer(req);
  if (!token) {
    if (required) throw new ApiError(401, 'Authentication required. Please sign in.');
    return;
  }

  try {
    const { payload } = await jwtVerify(token, getJwks(), {
      issuer: env.BETTER_AUTH_URL,
      audience: env.BETTER_AUTH_URL,
    });

    const userId = payload.sub;
    if (!userId) throw new Error('Token is missing a subject');

    const user = await findUserById(userId);
    if (!user) throw new ApiError(401, 'Account no longer exists.');
    if (user.isBanned) throw new ApiError(403, 'Your account has been suspended. Contact support.');

    req.user = user;
    req.auth = { userId: getUserId(user), tokenPayload: payload as Record<string, unknown> };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (required) throw new ApiError(401, 'Your session is invalid or has expired. Please sign in again.');
  }
}

/** Requires a valid BetterAuth JWT and an active, non-banned account. */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    await verifyAndLoad(req, true);
    next();
  } catch (error) {
    next(error);
  }
}

/** Attaches req.user when a valid token is present; otherwise continues anonymously. */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    await verifyAndLoad(req, false);
    next();
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 403) {
      next(error);
      return;
    }
    next();
  }
}

export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(new ApiError(401, 'Authentication required.'));
    if (!roles.includes(req.user.role)) {
      return next(new ApiError(403, 'You do not have permission to perform this action.'));
    }
    next();
  };
}

/** Pending and rejected sellers are blocked from every seller-only endpoint. */
export function requireApprovedSeller(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(new ApiError(401, 'Authentication required.'));
  if (req.user.role !== 'seller') {
    return next(new ApiError(403, 'Only approved sellers can access this resource.'));
  }
  if (req.user.sellerStatus !== 'approved') {
    return next(new ApiError(403, 'Your seller account is awaiting admin approval.'));
  }
  next();
}

export const requireAdmin = [
  authenticate,
  requireRole('admin'),
];
