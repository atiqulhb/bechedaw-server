import { NextFunction, Request, RequestHandler, Response } from 'express';
import { ObjectId } from 'mongodb';

export class ApiError extends Error {
  statusCode: number;
  details?: unknown;

  constructor(statusCode: number, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

export function newId(): string {
  return new ObjectId().toHexString();
}

export function isValidId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parsePagination(query: Record<string, unknown>, defaultLimit = 12, maxLimit = 48) {
  const rawPage = Number(query.page);
  const rawLimit = Number(query.limit);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(Math.floor(rawLimit), maxLimit) : defaultLimit;
  return { page, limit, skip: (page - 1) * limit };
}

export function paginationMeta(total: number, page: number, limit: number) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    total,
    page,
    limit,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
  };
}

export function toNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function publicUser(user: Record<string, any> | null | undefined) {
  if (!user) return null;
  const id = user.id ?? (user._id ? String(user._id) : undefined);
  return {
    id,
    name: user.name ?? '',
    email: user.email,
    image: user.image ?? user.profileImage ?? null,
    role: user.role ?? 'user',
    sellerStatus: user.sellerStatus ?? null,
    phone: user.phone ?? '',
    address: user.address ?? '',
    businessName: user.businessName ?? '',
    businessDescription: user.businessDescription ?? '',
    isBanned: Boolean(user.isBanned),
    createdAt: user.createdAt,
  };
}

export function sellerPublic(user: Record<string, any> | null | undefined) {
  if (!user) return null;
  return {
    id: user.id ?? (user._id ? String(user._id) : undefined),
    name: user.name ?? 'Bechedaw seller',
    image: user.image ?? null,
    businessName: user.businessName ?? '',
    businessDescription: user.businessDescription ?? '',
    address: user.address ?? '',
    memberSince: user.createdAt,
  };
}
