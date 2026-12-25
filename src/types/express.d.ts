import type { UserDoc } from '../types.js';

declare global {
  namespace Express {
    interface Request {
      user?: UserDoc;
      auth?: { userId: string; tokenPayload: Record<string, unknown> };
      validatedQuery?: any;
    }
  }
}

export {};
