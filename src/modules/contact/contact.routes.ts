import { Router } from 'express';
import { contactController } from './contact.controller';
import { validate } from '../common/middleware/validate.middleware';
import { authMiddleware } from '../common/middleware/auth.middleware';
import { roleMiddleware } from '../common/middleware/role.middleware';
import { publicFormLimiter } from '../common/middleware/rate-limit.middleware';
import { ROLES } from '../../constants';
import {
  createContactMessageSchema,
  getContactMessagesQuerySchema,
  updateContactStatusSchema,
} from './contact.schema';

const router = Router();

// Public contact form
router.post('/', publicFormLimiter, validate(createContactMessageSchema), contactController.create);

// Admin / editor inbox
router.use(authMiddleware, roleMiddleware(ROLES.ADMIN, ROLES.EDITOR));
router.get('/', validate(getContactMessagesQuerySchema, 'query'), contactController.list);
router.patch('/:id/status', validate(updateContactStatusSchema), contactController.updateStatus);
router.delete('/:id', contactController.remove);

export default router;
