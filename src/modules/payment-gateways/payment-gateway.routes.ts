import { Router } from 'express';
import { ROLES } from '../../constants';
import { authMiddleware } from '../common/middleware/auth.middleware';
import { roleMiddleware } from '../common/middleware/role.middleware';
import { validate } from '../common/middleware/validate.middleware';
import { paymentGatewayController } from './payment-gateway.controller';
import { gatewayParamsSchema, updateGatewaySchema } from './payment-gateway.schema';

const router = Router();

router.get('/public', paymentGatewayController.listPublic);

router.use(authMiddleware, roleMiddleware(ROLES.ADMIN));

router.get('/', paymentGatewayController.list);
router.put(
  '/:key',
  validate(gatewayParamsSchema, 'params'),
  validate(updateGatewaySchema),
  paymentGatewayController.update
);
router.post('/:key/test', validate(gatewayParamsSchema, 'params'), paymentGatewayController.test);

export default router;
