import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { isProduction } from '../config/env.js';
import { ApiError } from '../utils/http.js';

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({ success: false, message: `Route ${req.method} ${req.originalUrl} was not found.` });
}

export function errorHandler(error: any, _req: Request, res: Response, _next: NextFunction) {
  if (res.headersSent) return;

  if (error instanceof ApiError) {
    res.status(error.statusCode).json({
      success: false,
      message: error.message,
      ...(error.details ? { errors: error.details } : {}),
    });
    return;
  }

  if (error instanceof ZodError) {
    res.status(400).json({
      success: false,
      message: 'Please check the highlighted fields.',
      errors: error.issues.map((issue) => ({ field: issue.path.join('.') || 'form', message: issue.message })),
    });
    return;
  }

  // Duplicate key from a unique index (email, review per order, paid payment per order, ...)
  if (error?.code === 11000) {
    const field = Object.keys(error.keyPattern ?? {})[0] ?? 'value';
    const messages: Record<string, string> = {
      orderId: 'A record already exists for this order.',
      email: 'An account with this email already exists.',
      slug: 'A category with this slug already exists.',
      transactionId: 'Duplicate transaction detected.',
      userId: 'You already have a pending seller application.',
    };
    res.status(409).json({ success: false, message: messages[field] ?? 'This record already exists.' });
    return;
  }

  if (error?.name === 'MulterError') {
    res.status(400).json({
      success: false,
      message:
        error.code === 'LIMIT_FILE_SIZE'
          ? 'File is too large. Maximum size is 8 MB.'
          : `Upload error: ${error.message}`,
    });
    return;
  }

  if (error?.type === 'entity.too.large') {
    res.status(413).json({ success: false, message: 'Request body is too large.' });
    return;
  }

  const status = typeof error?.status === 'number' ? error.status : 500;
  console.error('[error]', error);
  res.status(status >= 400 && status < 600 ? status : 500).json({
    success: false,
    message:
      isProduction && status >= 500
        ? 'Something went wrong on our side. Please try again.'
        : error?.message || 'Internal server error.',
  });
}
