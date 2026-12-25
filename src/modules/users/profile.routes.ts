import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { ApiError, asyncHandler, publicUser } from '../../utils/http.js';
import { findUserById, updateUserById } from './user.repository.js';

const router = Router();
router.use(authenticate);

const imageUrlSchema = z
  .string()
  .trim()
  .max(600, 'Image URL is too long.')
  .refine(
    (value) => value === '' || /^https?:\/\/.+/i.test(value),
    'Profile image must be a valid http:// or https:// URL.',
  )
  .nullable()
  .optional();

const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(80).optional(),
  image: imageUrlSchema,
  phone: z
    .string()
    .trim()
    .max(24, 'Phone number is too long.')
    .refine(
      (value) => value === '' || /^[0-9+\-\s()]{7,24}$/.test(value),
      'Enter a valid phone number (7–24 characters).',
    )
    .optional(),
  address: z.string().trim().max(300, 'Address must be 300 characters or fewer.').optional(),
  businessName: z.string().trim().max(100, 'Business name must be 100 characters or fewer.').optional(),
  businessDescription: z
    .string()
    .trim()
    .max(800, 'Business description must be 800 characters or fewer.')
    .optional(),
});

router.get(
  '/me',
  asyncHandler(async (req, res) => {
    const user = await findUserById(req.auth!.userId);
    if (!user) throw new ApiError(404, 'Account not found.');
    res.json({ success: true, data: publicUser(user) });
  }),
);

router.patch(
  '/me',
  validateBody(updateProfileSchema),
  asyncHandler(async (req, res) => {
    const user = await findUserById(req.auth!.userId);
    if (!user) throw new ApiError(404, 'Account not found.');

    const payload = req.body as z.infer<typeof updateProfileSchema>;
    const updates: Record<string, unknown> = {};

    if (payload.name !== undefined) updates.name = payload.name;
    if (payload.phone !== undefined) updates.phone = payload.phone;
    if (payload.address !== undefined) updates.address = payload.address;

    if (payload.image !== undefined) {
      const normalized = payload.image && payload.image.trim() ? payload.image.trim() : null;
      updates.image = normalized;
      updates.profileImage = normalized;
    }

    // Only sellers can update their storefront/business details.
    if (user.role === 'seller') {
      if (payload.businessName !== undefined) {
        if (user.sellerStatus === 'approved' && payload.businessName.length < 2) {
          throw new ApiError(400, 'Business name must be at least 2 characters.', [
            { field: 'businessName', message: 'Business name must be at least 2 characters.' },
          ]);
        }
        updates.businessName = payload.businessName;
      }
      if (payload.businessDescription !== undefined) {
        updates.businessDescription = payload.businessDescription;
      }
    }

    if (Object.keys(updates).length === 0) {
      res.json({ success: true, message: 'No changes to save.', data: publicUser(user) });
      return;
    }

    await updateUserById(req.auth!.userId, updates);
    const updated = await findUserById(req.auth!.userId);

    res.json({
      success: true,
      message: 'Profile updated successfully.',
      data: publicUser(updated),
    });
  }),
);

export default router;
