import { Router } from 'express';
import { donationCategoryController } from './donation-category.controller';
import { authMiddleware } from '../common/middleware/auth.middleware';
import { roleMiddleware } from '../common/middleware/role.middleware';
import { ROLES } from '../../constants';

// Content management is limited to admins and editors
const staffOnly = [authMiddleware, roleMiddleware(ROLES.ADMIN, ROLES.EDITOR)];
import { persistUploads } from '../uploads/file-store';
import { validate } from '../common/middleware/validate.middleware';
import { createDonationCategorySchema, updateDonationCategorySchema } from './donation-category.schema';
import { upload } from '../uploads/upload.middleware';

const router = Router();

// Get all donation categories (admin)
router.get('/admin', ...staffOnly, donationCategoryController.getAllDonationCategories);
// Get donation category by slug (admin)
router.get('/admin/:slug', ...staffOnly, donationCategoryController.getDonationCategoryBySlug);
// Get single donation category by ID (admin)
router.get('/admin/:id', ...staffOnly, donationCategoryController.getDonationCategoryById);

// Get all donation categories (public)
router.get('/', donationCategoryController.getAllDonationCategories);

// Get donation category by slug (public)
router.get('/:slug', donationCategoryController.getDonationCategoryBySlug);

// Get single donation category by ID (public)
router.get('/:id', donationCategoryController.getDonationCategoryById);

// All mutation routes require authentication
router.use(...staffOnly);

// Create new donation category - handle thumbnail file upload
router.post(
  '/',
  upload.fields([
    { name: 'thumbnail', maxCount: 1 },
    // Accept alias 'image' in case frontend sends singular field name
    { name: 'image', maxCount: 1 },
  ]),
  validate(createDonationCategorySchema),
  persistUploads,
  donationCategoryController.createDonationCategory
);

// Update donation category - handle thumbnail file upload
router.put(
  '/:id',
  upload.fields([
    { name: 'thumbnail', maxCount: 1 },
    // Accept alias 'image' to mirror POST
    { name: 'image', maxCount: 1 },
  ]),
  validate(updateDonationCategorySchema),
  persistUploads,
  donationCategoryController.updateDonationCategory
);

// Delete donation category
router.delete('/:id', donationCategoryController.deleteDonationCategory);

export default router;

