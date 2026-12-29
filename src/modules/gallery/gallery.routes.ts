import { Router } from 'express';
import { galleryController } from './gallery.controller';
import { authMiddleware } from '../common/middleware/auth.middleware';
import { roleMiddleware } from '../common/middleware/role.middleware';
import { ROLES } from '../../constants';

// Content management is limited to admins and editors
const staffOnly = [authMiddleware, roleMiddleware(ROLES.ADMIN, ROLES.EDITOR)];
import { persistUploads } from '../uploads/file-store';
import { validate } from '../common/middleware/validate.middleware';
import { createGalleryItemSchema, updateGalleryItemSchema } from './gallery.schema';
import { upload } from '../uploads/upload.middleware';

const router = Router();

// Get all gallery items (admin)
router.get('/admin', ...staffOnly, galleryController.getAllGalleryItems);
// Get single gallery item by ID (admin)
router.get('/admin/:id', ...staffOnly, galleryController.getGalleryItemById);

// Get all gallery items (public)
router.get('/', galleryController.getAllGalleryItems);

// Get single gallery item (public)
router.get('/:id', galleryController.getGalleryItemById);

// All mutation routes require authentication
router.use(...staffOnly);

// Create new gallery item
router.post(
  '/',
  upload.fields([
    { name: 'media', maxCount: 1 },
    { name: 'image', maxCount: 1 },
  ]),
  validate(createGalleryItemSchema),
  persistUploads,
  galleryController.createGalleryItem
);

// Update gallery item
router.put(
  '/:id',
  upload.fields([
    { name: 'media', maxCount: 1 },
    { name: 'image', maxCount: 1 },
  ]),
  validate(updateGalleryItemSchema),
  persistUploads,
  galleryController.updateGalleryItem
);

// Delete gallery item
router.delete('/:id', galleryController.deleteGalleryItem);

export default router;

