import { Router } from 'express';
import { z } from 'zod';
import { COLLECTIONS, collection } from '../../config/database.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import type { CategoryDoc } from '../../types.js';
import { ApiError, asyncHandler, isValidId } from '../../utils/http.js';

const imageSchema = z
  .string()
  .trim()
  .min(1, 'Image is required')
  .refine(
    (value) => /^https?:\/\//i.test(value) || value.startsWith('/'),
    'Image must be an http(s) URL or a site-relative path',
  );

const categorySchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(60),
  description: z.string().trim().min(10, 'Description must be at least 10 characters').max(500),
  image: imageSchema,
  isActive: z.boolean().optional().default(true),
});

export function categoriesCollection() {
  return collection<CategoryDoc>(COLLECTIONS.categories);
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 60);
}

async function withListingCounts(match: Record<string, unknown>) {
  return categoriesCollection()
    .aggregate([
      { $match: match },
      {
        $lookup: {
          from: COLLECTIONS.listings,
          let: { categoryId: { $toString: '$_id' } },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ['$categoryId', '$$categoryId'] },
                status: 'active',
                isDeleted: { $ne: true },
              },
            },
            { $count: 'count' },
          ],
          as: 'listingStats',
        },
      },
      {
        $addFields: {
          listingCount: { $ifNull: [{ $first: '$listingStats.count' }, 0] },
        },
      },
      { $project: { listingStats: 0 } },
      { $sort: { listingCount: -1, name: 1 } },
    ])
    .toArray();
}

/* ------------------------------- Public routes ------------------------------ */
export const publicCategoriesRouter = Router();

publicCategoriesRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const categories = await withListingCounts({ isActive: true });
    res.json({ success: true, data: categories });
  }),
);

publicCategoriesRouter.get(
  '/:slug',
  asyncHandler(async (req, res) => {
    const slug = String(req.params.slug).toLowerCase();
    const category = await categoriesCollection().findOne({ slug, isActive: true });
    if (!category) throw new ApiError(404, 'Category not found.');
    res.json({ success: true, data: category });
  }),
);

/* -------------------------------- Admin routes ------------------------------ */
export const adminCategoriesRouter = Router();

adminCategoriesRouter.use(authenticate, requireRole('admin'));

adminCategoriesRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const categories = await withListingCounts({});
    res.json({ success: true, data: categories });
  }),
);

adminCategoriesRouter.post(
  '/',
  validateBody(categorySchema),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof categorySchema>;
    const slug = slugify(body.name);
    if (!slug) throw new ApiError(400, 'Category name must contain letters or numbers.');

    const existing = await categoriesCollection().findOne({ slug });
    if (existing) throw new ApiError(409, 'A category with a similar name already exists.');

    const now = new Date();
    const category: CategoryDoc = {
      _id: slug,
      name: body.name,
      slug,
      description: body.description,
      image: body.image,
      isActive: body.isActive,
      createdAt: now,
      updatedAt: now,
    };
    await categoriesCollection().insertOne(category);
    res.status(201).json({ success: true, message: 'Category created.', data: category });
  }),
);

adminCategoriesRouter.patch(
  '/:id',
  validateBody(categorySchema.partial()),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!isValidId(id) && !/^[a-z0-9-]+$/.test(id)) throw new ApiError(400, 'Invalid category id.');

    const existing = await categoriesCollection().findOne({ _id: id });
    if (!existing) throw new ApiError(404, 'Category not found.');

    const body = req.body as Partial<z.infer<typeof categorySchema>>;
    const update: Partial<CategoryDoc> = { ...body, updatedAt: new Date() };

    // Keep the slug stable once created so existing links do not break.
    if (body.name && body.name !== existing.name) {
      const newSlug = slugify(body.name);
      if (newSlug && newSlug !== existing.slug) {
        const clash = await categoriesCollection().findOne({ slug: newSlug });
        if (clash) throw new ApiError(409, 'A category with a similar name already exists.');
        update.slug = newSlug;
      }
    }

    await categoriesCollection().updateOne({ _id: id }, { $set: update });
    const category = await categoriesCollection().findOne({ _id: id });
    res.json({ success: true, message: 'Category updated.', data: category });
  }),
);

adminCategoriesRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const existing = await categoriesCollection().findOne({ _id: id });
    if (!existing) throw new ApiError(404, 'Category not found.');

    const attachedListings = await collection(COLLECTIONS.listings).countDocuments({
      categoryId: id,
      isDeleted: { $ne: true },
    });
    if (attachedListings > 0) {
      throw new ApiError(
        409,
        `This category has ${attachedListings} listing(s) attached. Reassign or remove them before deleting it.`,
      );
    }

    await categoriesCollection().deleteOne({ _id: id });
    res.json({ success: true, message: 'Category deleted.' });
  }),
);
