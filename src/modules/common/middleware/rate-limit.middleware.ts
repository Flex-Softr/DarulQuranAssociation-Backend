import rateLimit from 'express-rate-limit';

/**
 * Global API limiter (per client IP; requires `trust proxy` to be set correctly behind nginx)
 * The website renders pages and resizes images on its own server, so all its visitors arrive
 * from one address. Images are not counted, and the limit leaves room for a busy site.
 * Logins and public forms have their own, much lower limits below.
 */
export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5000,
  skip: (req) => req.method === 'GET' && req.path.startsWith('/uploads/'),
  message: { success: false, message: 'Too many requests from this IP, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Strict limiter for credential endpoints (login, password reset, register)
 */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { success: false, message: 'Too many attempts, please try again in 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Limiter for public form submissions (volunteer, member, contact, donation init)
 */
export const publicFormLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  message: { success: false, message: 'Too many submissions, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});
