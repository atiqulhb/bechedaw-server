import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const optionalString = z
  .string()
  .optional()
  .transform((value) => (value && value.trim() ? value.trim() : undefined));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_URL: z.string().url().default('http://localhost:3000'),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  BETTER_AUTH_URL: z.string().url().default('http://localhost:3000'),
  STRIPE_SECRET_KEY: optionalString,
  STRIPE_WEBHOOK_SECRET: optionalString,
  STRIPE_CURRENCY: z.string().default('bdt'),
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  CLOUDINARY_CLOUD_NAME: optionalString,
  CLOUDINARY_API_KEY: optionalString,
  CLOUDINARY_API_SECRET: optionalString,
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid environment configuration');
}

const raw = parsed.data;
const cleanUrl = (value: string) => value.replace(/\/+$/, '');
const isPlaceholder = (value?: string) => !value || /replace_me|your_/i.test(value);

export const env = {
  ...raw,
  CLIENT_URL: cleanUrl(raw.CLIENT_URL),
  BETTER_AUTH_URL: cleanUrl(raw.BETTER_AUTH_URL),
  STRIPE_SECRET_KEY: isPlaceholder(raw.STRIPE_SECRET_KEY) ? undefined : raw.STRIPE_SECRET_KEY,
  STRIPE_WEBHOOK_SECRET: isPlaceholder(raw.STRIPE_WEBHOOK_SECRET)
    ? undefined
    : raw.STRIPE_WEBHOOK_SECRET,
  GEMINI_API_KEY: isPlaceholder(raw.GEMINI_API_KEY) ? undefined : raw.GEMINI_API_KEY,
};

export const isProduction = env.NODE_ENV === 'production';
