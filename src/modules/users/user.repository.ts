import { Filter, ObjectId } from 'mongodb';
import { COLLECTIONS, collection } from '../../config/database.js';
import type { UserDoc } from '../../types.js';

export function usersCollection() {
  return collection<any>(COLLECTIONS.users);
}

export function getUserId(user: { id?: string; _id?: unknown } | null | undefined): string {
  if (!user) return '';
  if (user.id !== undefined && user.id !== null) return String(user.id);
  return user._id ? String(user._id) : '';
}

function idFilter(id: string): Filter<any> {
  const or: Filter<any>[] = [{ id }];
  if (ObjectId.isValid(id)) {
    or.push({ _id: new ObjectId(id) });
  }
  or.push({ _id: id });
  return { $or: or };
}

export async function findUserById(id: string): Promise<UserDoc | null> {
  if (!id) return null;
  const user = await usersCollection().findOne(idFilter(id));
  return user as UserDoc | null;
}

export async function findUserByEmail(email: string): Promise<UserDoc | null> {
  const user = await usersCollection().findOne({ email: email.toLowerCase().trim() });
  return user as UserDoc | null;
}

export async function updateUserById(id: string, update: Record<string, unknown>) {
  return usersCollection().updateOne(idFilter(id), {
    $set: { ...update, updatedAt: new Date() },
  });
}

export async function findUsersByIds(ids: string[]): Promise<Map<string, UserDoc>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();

  const or: Filter<any>[] = [{ id: { $in: unique } }];
  const objectIds = unique.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
  if (objectIds.length) or.push({ _id: { $in: objectIds } });
  or.push({ _id: { $in: unique } });

  const users = (await usersCollection().find({ $or: or }).toArray()) as UserDoc[];
  const map = new Map<string, UserDoc>();
  for (const user of users) {
    map.set(getUserId(user), user);
    if (user.id) map.set(String(user.id), user);
    if (user._id) map.set(String(user._id), user);
  }
  return map;
}

export async function countUsers(filter: Filter<any> = {}) {
  return usersCollection().countDocuments(filter);
}
