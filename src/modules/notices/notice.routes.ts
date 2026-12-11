import { Router } from 'express';
import { noticeController } from './notice.controller';
import { authMiddleware } from '../common/middleware/auth.middleware';
import { roleMiddleware } from '../common/middleware/role.middleware';
import { ROLES } from '../../constants';

// Content management is limited to admins and editors
const staffOnly = [authMiddleware, roleMiddleware(ROLES.ADMIN, ROLES.EDITOR)];
import { validate } from '../common/middleware/validate.middleware';
import { createNoticeSchema, updateNoticeSchema } from './notice.schema';

const router = Router();

// Get all notices (admin)
router.get('/admin', ...staffOnly, noticeController.getAllNotices);

// Get single notice by ID (admin)
router.get('/admin/:id', ...staffOnly, noticeController.getNoticeById);

// Get all notices (public)
router.get('/', noticeController.getAllNotices);

// Get single notice (public)
router.get('/:id', noticeController.getNoticeById);

// All mutation routes require authentication
router.use(...staffOnly);

// Create new notice
router.post('/', validate(createNoticeSchema), noticeController.createNotice);

// Update notice
router.put('/:id', validate(updateNoticeSchema), noticeController.updateNotice);

// Delete notice
router.delete('/:id', noticeController.deleteNotice);

export default router;

