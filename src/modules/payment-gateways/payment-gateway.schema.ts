import { z } from 'zod';
import { GATEWAY_KEYS } from './payment-gateway.model';

export const gatewayParamsSchema = z.object({ key: z.enum(GATEWAY_KEYS) });

export const updateGatewaySchema = z.object({
  enabled: z.boolean(),
  isLive: z.boolean(),
  merchantId: z.string().trim().min(1, 'Store / merchant ID is required').max(200),
  // Left out = keep the stored password
  password: z.string().trim().min(1).max(500).optional(),
  payWithCharge: z.boolean().optional(),
});

export type UpdateGatewayInput = z.infer<typeof updateGatewaySchema>;
