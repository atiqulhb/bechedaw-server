import { Router } from 'express';
import multer from 'multer';
import { authenticate } from '../../middleware/auth.js';
import { uploadBuffer } from '../../config/cloudinary.js';
import { ApiError, asyncHandler } from '../../utils/http.js';

const router = Router();
router.use(authenticate);

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      cb(new ApiError(400, 'Only JPG, PNG, or WebP images are allowed.') as any);
      return;
    }
    cb(null, true);
  },
});

const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.mimetype)) {
      cb(new ApiError(400, 'Document must be a JPG, PNG, WebP, or PDF file.') as any);
      return;
    }
    cb(null, true);
  },
});

router.post(
  '/image',
  imageUpload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new ApiError(400, 'Choose an image file to upload.');
    const folder = req.user?.role === 'seller' ? 'bechedaw/listings' : 'bechedaw/profiles';
    const result = await uploadBuffer(req.file.buffer, { folder, resourceType: 'image' });
    res.status(201).json({ success: true, data: result });
  }),
);

router.post(
  '/document',
  documentUpload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new ApiError(400, 'Choose a document file to upload.');
    const resourceType = req.file.mimetype === 'application/pdf' ? 'raw' : 'image';
    const result = await uploadBuffer(req.file.buffer, {
      folder: 'bechedaw/private/documents',
      resourceType,
      access: 'private',
    });
    // This opaque reference is resolved to a short-lived signed URL only for admins.
    res.status(201).json({
      success: true,
      data: { reference: `cloudinary:${resourceType}:${result.publicId}` },
    });
  }),
);

export default router;
