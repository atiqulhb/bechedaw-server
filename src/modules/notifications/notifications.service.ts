import { COLLECTIONS, collection } from '../../config/database.js';
import type { NotificationDoc } from '../../types.js';
import { newId } from '../../utils/http.js';
import { usersCollection } from '../users/user.repository.js';

interface NotificationInput {
  type: string;
  title: string;
  message: string;
  link?: string;
}

export function notificationsCollection() {
  return collection<NotificationDoc>(COLLECTIONS.notifications);
}

export async function notifyUser(userId: string, input: NotificationInput): Promise<void> {
  if (!userId) return;
  await notificationsCollection().insertOne({
    _id: newId(),
    userId,
    type: input.type,
    title: input.title,
    message: input.message,
    link: input.link,
    isRead: false,
    createdAt: new Date(),
  });
}

export async function notifyAdmins(input: NotificationInput): Promise<void> {
  const admins = await usersCollection().find({ role: 'admin', isBanned: { $ne: true } }).project({ id: 1 }).toArray();
  if (!admins.length) return;

  const now = new Date();
  const docs = admins.map((admin) => ({
    _id: newId(),
    userId: String(admin.id ?? admin._id),
    type: input.type,
    title: input.title,
    message: input.message,
    link: input.link,
    isRead: false,
    createdAt: now,
  }));
  await notificationsCollection().insertMany(docs as NotificationDoc[]);
}

export async function listNotifications(userId: string, limit = 30) {
  const docs = await notificationsCollection()
    .find({ userId })
    .sort({ createdAt: -1 })
    .limit(Math.min(Math.max(limit, 1), 100))
    .toArray();
  const unread = await notificationsCollection().countDocuments({ userId, isRead: false });
  return { notifications: docs, unread };
}
