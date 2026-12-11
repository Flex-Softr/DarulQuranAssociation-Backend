import { z } from 'zod';
import {
  loginSchema,
  registerSchema,
  authChangePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
} from '../users/user.schema';

/**
 * Zod schemas for authentication
 */
export { registerSchema, loginSchema, authChangePasswordSchema, forgotPasswordSchema, resetPasswordSchema };

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
