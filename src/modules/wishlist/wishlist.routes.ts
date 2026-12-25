import { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { ApiError, asyncHandler, isValidId } from '../../utils/http.js';
import { listingsCollection, serializeListings } from '../listings/listings.helpers.js';
import { findUserById, updateUserById } from '../users/user.repository.js';

const router = Router();
router.use(authenticate, requireRole('user', 'seller'));

async function getWishlistIds(userId: string): Promise<string[]> {
  const user = await findUserById(userId);
  return Array.isArray(user?.wishlist) ? user!.wishlist!.map(String) : [];
}

router.get(
  '/ids',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await getWishlistIds(req.auth!.userId) });
  }),
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const ids = await getWishlistIds(req.auth!.userId);
    if (!ids.length) {
      res.json({ success: true, data: [] });
      return;
    }

    const listings = await listingsCollection()
      .find({ _id: { $in: ids }, isDeleted: { $ne: true } })
      .sort({ createdAt: -1 })
      .toArray();

    res.json({ success: true, data: await serializeListings(listings) });
  }),
);

router.post(
  '/:listingId',
  asyncHandler(async (req, res) => {
    const listingId = String(req.params.listingId);
    if (!isValidId(listingId)) throw new ApiError(404, 'Listing not found.');

    const listing = await listingsCollection().findOne({ _id: listingId, isDeleted: { $ne: true } });
    if (!listing) throw new ApiError(404, 'Listing not found.');
    if (listing.sellerId === req.auth!.userId) {
      throw new ApiError(409, 'You cannot add your own listing to your wishlist.');
    }

    const ids = await getWishlistIds(req.auth!.userId);
    const alreadySaved = ids.includes(listingId);

    if (alreadySaved) {
      await updateUserById(req.auth!.userId, { wishlist: ids.filter((id) => id !== listingId) });
    } else {
      await updateUserById(req.auth!.userId, { wishlist: [...ids, listingId] });
    }

    res.json({
      success: true,
      message: alreadySaved ? 'Removed from your wishlist.' : 'Saved to your wishlist.',
      data: { wishlisted: !alreadySaved },
    });
  }),
);

export default router;
