import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { ApiError, asyncHandler } from '../../utils/http.js';
import { listNotifications, notificationsCollection } from './notifications.service.js';

const router = Router();

router.use(authenticate);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const limit = Number(req.query.limit) || 30;
    const data = await listNotifications(req.auth!.userId, limit);
    res.json({ success: true, data });
  }),
);

router.patch(
  '/read-all',
  asyncHandler(async (req, res) => {
    await notificationsCollection().updateMany(
      { userId: req.auth!.userId, isRead: false },
      { $set: { isRead: true } },
    );
    res.json({ success: true, message: 'All notifications marked as read.' });
  }),
);

router.patch(
  '/:id/read',
  asyncHandler(async (req, res) => {
    const result = await notificationsCollection().updateOne(
      { _id: req.params.id, userId: req.auth!.userId },
      { $set: { isRead: true } },
    );
    if (!result.matchedCount) throw new ApiError(404, 'Notification not found.');
    res.json({ success: true, message: 'Notification marked as read.' });
  }),
);

export default router;
