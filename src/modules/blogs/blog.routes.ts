import { Router } from 'express';
import { blogController } from './blog.controller';
import { authMiddleware } from '../common/middleware/auth.middleware';
import { roleMiddleware } from '../common/middleware/role.middleware';
import { ROLES } from '../../constants';

// Content management is limited to admins and editors
const staffOnly = [authMiddleware, roleMiddleware(ROLES.ADMIN, ROLES.EDITOR)];
import { persistUploads } from '../uploads/file-store';
import { validate } from '../common/middleware/validate.middleware';
import { createBlogSchema, updateBlogSchema } from './blog.schema';
import { upload } from '../uploads/upload.middleware';

const router = Router();

// Get all blogs (admin) - requires authentication
router.get('/admin', ...staffOnly, blogController.getAllBlogs);
router.get('/admin/:id', ...staffOnly, blogController.getBlogById);

// Get all blogs (public)
router.get('/', blogController.getAllBlogs);

// Get single blog (public)
router.get('/:id', blogController.getBlogById);


// All mutation routes require authentication
router.use(...staffOnly);



// Get single blog (admin) - requires authentication


// Create new blog (admin) - handle thumbnail (single) and images (multiple) file uploads
// Create blog. '/' is what the dashboard calls; '/admin' kept for backward compatibility.
router.post(
  ['/', '/admin'],
  upload.fields([
    { name: 'thumbnail', maxCount: 1 },
    { name: 'images', maxCount: 20 },
    // Accept alias 'image' in case frontend sends singular field name
    { name: 'image', maxCount: 20 },
  ]),
  validate(createBlogSchema),
  persistUploads,
  blogController.createBlog
);

// Update blog - handle thumbnail (single) and images (multiple) file uploads
router.put(
  '/:id',
  upload.fields([
    { name: 'thumbnail', maxCount: 1 },
    { name: 'images', maxCount: 20 },
    // Accept alias 'image' in case frontend sends singular field name
    { name: 'image', maxCount: 20 },
  ]),
  validate(updateBlogSchema),
  persistUploads,
  blogController.updateBlog
);

// Delete blog
router.delete('/:id', blogController.deleteBlog);

export default router;

