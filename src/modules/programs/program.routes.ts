import { Router } from 'express';
import { programController } from './program.controller';
import { authMiddleware } from '../common/middleware/auth.middleware';
import { roleMiddleware } from '../common/middleware/role.middleware';
import { ROLES } from '../../constants';

// Content management is limited to admins and editors
const staffOnly = [authMiddleware, roleMiddleware(ROLES.ADMIN, ROLES.EDITOR)];
import { persistUploads } from '../uploads/file-store';
import { validate } from '../common/middleware/validate.middleware';
import { createProgramSchema, listProgramsQuerySchema, updateProgramSchema } from './program.schema';
import { upload } from '../uploads/upload.middleware';

const router = Router();

// Get all programs (admin)
router.get('/admin', ...staffOnly, validate(listProgramsQuerySchema, 'query'), programController.getAllPrograms);
// Get program by slug (admin)
router.get('/admin/slug/:slug', ...staffOnly, programController.getProgramBySlug);
// Get single program by ID (admin)
router.get('/admin/:id', ...staffOnly, programController.getProgramById);

// Get all programs (public)
router.get('/', validate(listProgramsQuerySchema, 'query'), programController.getAllPrograms);

// Get program by slug (public)
router.get('/slug/:slug', programController.getProgramBySlug);

// Get single program by ID (public)
router.get('/:id', programController.getProgramById);

// All mutation routes require authentication
router.use(...staffOnly);

// Create new program - handle thumbnail (single) and media (multiple) file uploads
router.post(
  '/',
  upload.fields([
    { name: 'thumbnail', maxCount: 1 },
    { name: 'media', maxCount: 20 },
    // Accept alias 'image' similar to blogs for flexibility
    { name: 'image', maxCount: 20 },
  ]),
  validate(createProgramSchema, 'body', { clearable: ['area', 'duration'] }),
  persistUploads,
  programController.createProgram
);

// Update program - handle thumbnail (single) and media (multiple) file uploads
router.put(
  '/:id',
  upload.fields([
    { name: 'thumbnail', maxCount: 1 },
    { name: 'media', maxCount: 20 },
    // Accept alias 'image' similar to blogs for flexibility
    { name: 'image', maxCount: 20 },
  ]),
  validate(updateProgramSchema, 'body', { clearable: ['area', 'duration'] }),
  persistUploads,
  programController.updateProgram
);

// Delete program
router.delete('/:id', programController.deleteProgram);

export default router;

