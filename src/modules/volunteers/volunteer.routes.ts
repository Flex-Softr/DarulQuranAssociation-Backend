import { Router } from 'express';
import { volunteerController } from './volunteer.controller';
import { authMiddleware } from '../common/middleware/auth.middleware';
import { roleMiddleware } from '../common/middleware/role.middleware';
import { ROLES } from '../../constants';
import { publicFormLimiter } from '../common/middleware/rate-limit.middleware';
import { persistUploads } from '../uploads/file-store';
import { validate } from '../common/middleware/validate.middleware';
import {
  createVolunteerSchema,
  updateVolunteerStatusSchema,
  getVolunteersQuerySchema,
} from './volunteer.schema';
import { uploadVolunteerProfileImage } from '../uploads/upload.middleware';

const router = Router();

// Create volunteer application (public - no auth required)
router.post(
  '/',
  publicFormLimiter,
  uploadVolunteerProfileImage.single('profileImage'),
  validate(createVolunteerSchema),
  persistUploads,
  volunteerController.createVolunteerApplication
);

// All routes below require authentication
// Volunteer applications contain personal data: admins only
router.use(authMiddleware, roleMiddleware(ROLES.ADMIN));

// Get all volunteer applications with pagination and filters
router.get(
  '/',
  validate(getVolunteersQuerySchema, 'query'),
  volunteerController.getAllVolunteerApplications
);

// Update volunteer application status
router.patch(
  '/:id/status',
  validate(updateVolunteerStatusSchema),
  volunteerController.updateVolunteerApplicationStatus
);

// Delete volunteer application
router.delete('/:id', volunteerController.deleteVolunteerApplication);

export default router;

