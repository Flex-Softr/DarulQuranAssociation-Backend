import cors from 'cors';
import { Request, Response, NextFunction } from 'express';
import { config } from '../../../config';
import { logger } from '../utils/logger';

/** Strip trailing slashes so https://a.com matches https://a.com/ in CORS_ORIGIN */
const normalizeOrigin = (value: string) => value.trim().replace(/\/+$/, '');

const wildcard = config.cors.origin.includes('*');

/** Explicit allow-list: CORS_ORIGIN entries + FRONTEND_URL */
const allowList = new Set(
  [...config.cors.origin.filter((o) => o !== '*'), config.urls.frontend].map(normalizeOrigin)
);

if (wildcard && config.nodeEnv === 'production') {
  logger.warn(
    'CORS_ORIGIN contains "*". Credentialed requests (refresh-token cookie) are only allowed for FRONTEND_URL and explicit origins.'
  );
}

const isAllowListed = (origin: string): boolean => {
  if (allowList.has(normalizeOrigin(origin))) return true;
  // In non-production, allow any localhost / 127.0.0.1 origin
  if (config.nodeEnv !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    return true;
  }
  return false;
};

/**
 * Check if a path is a payment gateway callback (form POST from SSLCommerz)
 */
const isPaymentCallbackRoute = (path: string): boolean =>
  /\/payment\/(success|fail|cancel|ipn)$/.test(path);

const paymentCallbackCorsMiddleware = cors({
  origin: true,
  credentials: false,
  methods: ['POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type'],
});

const baseOptions = {
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Accept-Language'],
};

/** Allow-listed origins: credentials (cookies) allowed */
const credentialedCors = cors({ ...baseOptions, origin: true, credentials: true });

/** Any other origin when CORS_ORIGIN is "*": readable responses but never with credentials */
const publicCors = cors({ ...baseOptions, origin: true, credentials: false });

export const corsMiddleware = (req: Request, res: Response, next: NextFunction) => {
  if (isPaymentCallbackRoute(req.path)) {
    return paymentCallbackCorsMiddleware(req, res, next);
  }

  const origin = req.headers.origin;

  // Same-origin, server-to-server, curl, etc.
  if (!origin) {
    return next();
  }

  if (isAllowListed(origin)) {
    return credentialedCors(req, res, next);
  }

  if (wildcard) {
    return publicCors(req, res, next);
  }

  // Not allowed: answer without CORS headers so the browser blocks it
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  return next();
};
