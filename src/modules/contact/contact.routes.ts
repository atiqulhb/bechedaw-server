import { Router } from 'express';
import { z } from 'zod';
import { COLLECTIONS, collection } from '../../config/database.js';
import { validateBody } from '../../middleware/validate.js';
import type { ContactMessageDoc } from '../../types.js';
import { asyncHandler, newId } from '../../utils/http.js';

const router = Router();

const contactSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
  email: z.string().trim().email('Enter a valid email address').max(150),
  subject: z.string().trim().min(3, 'Subject must be at least 3 characters').max(150),
  message: z.string().trim().min(10, 'Message must be at least 10 characters').max(3000),
});

router.post(
  '/',
  validateBody(contactSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof contactSchema>;
    const doc: ContactMessageDoc = {
      _id: newId(),
      name: body.name,
      email: body.email.toLowerCase(),
      subject: body.subject,
      message: body.message,
      createdAt: new Date(),
    };
    await collection<ContactMessageDoc>(COLLECTIONS.contactMessages).insertOne(doc);
    res.status(201).json({
      success: true,
      message: "Thanks for reaching out! We've received your message and will reply by email.",
      data: { id: doc._id },
    });
  }),
);

export default router;
