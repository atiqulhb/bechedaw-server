import { Collection, Db, Document, MongoClient } from 'mongodb';
import { env } from './env.js';

let client: MongoClient | null = null;
let database: Db | null = null;

export async function connectDb(): Promise<Db> {
  if (database) return database;

  client = new MongoClient(env.MONGODB_URI, {
    serverSelectionTimeoutMS: 10000,
  });
  await client.connect();
  database = client.db();
  console.log(`[db] Connected to MongoDB database "${database.databaseName}"`);
  return database;
}

export function getDb(): Db {
  if (!database) {
    throw new Error('Database has not been connected yet');
  }
  return database;
}

export function collection<T extends Document = Document>(name: string): Collection<T> {
  return getDb().collection<T>(name);
}

export async function closeDb(): Promise<void> {
  if (client) {
    await client.close();
    client = null;
    database = null;
  }
}

export const COLLECTIONS = {
  users: 'users',
  categories: 'categories',
  listings: 'listings',
  orders: 'orders',
  payments: 'payments',
  reviews: 'reviews',
  sellerApplications: 'sellerApplications',
  notifications: 'notifications',
  contactMessages: 'contactMessages',
} as const;
