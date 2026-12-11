import { Router } from 'express';
import { authController } from './auth.controller';
import { validate } from '../common/middleware/validate.middleware';
import {
  registerSchema,
  loginSchema,
  authChangePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
} from './auth.schema';
import { authMiddleware } from '../common/middleware/auth.middleware';
import { authLimiter } from '../common/middleware/rate-limit.middleware';

const router = Router();

// Register (disabled unless ALLOW_PUBLIC_REGISTRATION=true; role is always "donors")
router.post('/register', authLimiter, validate(registerSchema), authController.register);

// Login
router.post('/login', authLimiter, validate(loginSchema), authController.login);

// Refresh token (httpOnly cookie)
router.post('/refresh', authController.refresh);

// Logout (requires authentication)
router.post('/logout', authMiddleware, authController.logout);

// Change password
router.post(
  '/change-password',
  authMiddleware,
  validate(authChangePasswordSchema),
  authController.changePassword
);

// Forgot / reset password
router.post('/forgot-password', authLimiter, validate(forgotPasswordSchema), authController.forgotPassword);
router.post('/reset-password', authLimiter, validate(resetPasswordSchema), authController.resetPassword);

export default router;
