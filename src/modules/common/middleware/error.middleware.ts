import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import mongoose from 'mongoose';
import { config } from '../../../config';
import { HTTP_STATUS } from '../../../constants';
import { logger } from '../utils/logger';

/**
 * Custom API Error class
 */
export class ApiError extends Error {
  statusCode: number;
  details?: unknown;

  constructor(statusCode: number, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

/**
 * Central error handling middleware
 * Handles all errors and sends structured JSON response
 */
export const errorMiddleware = (
  err: Error | ApiError | ZodError | mongoose.Error,
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  // Log error for debugging (expected 4xx ApiErrors without stack to keep logs readable)
  const statusCode = err instanceof ApiError ? err.statusCode : (err as { status?: number }).status;
  const isClientError =
    err instanceof ZodError || err instanceof mongoose.Error.CastError || (statusCode !== undefined && statusCode < 500);
  if (isClientError) {
    logger.warn(`${req.method} ${req.path} -> ${statusCode ?? ''} ${err.message}`);
  } else {
    logger.error('Error occurred:', {
      message: err.message,
      stack: err.stack,
      path: req.path,
      method: req.method,
    });
  }

  // Handle known error types
  if (err instanceof ApiError) {
    // Log validation details for debugging
    if (err.details && Array.isArray(err.details) && config.nodeEnv === 'development') {
      // Never log the request body: it can contain passwords, tokens and personal data
      logger.error('Validation errors:', {
        details: err.details,
        path: req.path,
      });
    }
    
    // Set cache-control headers for unauthorized responses to prevent browser caching
    if (err.statusCode === HTTP_STATUS.UNAUTHORIZED) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    
    const payload: Record<string, unknown> = {
      success: false,
      message: err.message,
    };
    if (typeof err.details !== 'undefined') {
      payload.details = err.details;
    }
    res.status(err.statusCode).json(payload);
    return;
  }

  // Handle Zod validation errors
  if (err instanceof ZodError) {
    const errors = err.errors.map((e) => ({
      path: e.path.join('.'),
      message: e.message,
    }));

    res.status(HTTP_STATUS.BAD_REQUEST).json({
      success: false,
      message: 'Validation failed',
      details: errors,
    });
    return;
  }

  // Handle Mongoose validation errors
  if (err instanceof mongoose.Error.ValidationError) {
    const errors = Object.values(err.errors).map((e) => ({
      path: e.path,
      message: e.message,
    }));

    res.status(HTTP_STATUS.BAD_REQUEST).json({
      success: false,
      message: 'Validation failed',
      details: errors,
    });
    return;
  }

  // An id that cannot exist, or a value of the wrong type
  if (err instanceof mongoose.Error.CastError) {
    const isId = err.path === '_id';
    res.status(isId ? HTTP_STATUS.NOT_FOUND : HTTP_STATUS.BAD_REQUEST).json({
      success: false,
      message: isId ? 'Not found' : `Invalid value for ${err.path}`,
    });
    return;
  }

  // Errors Express raises for a bad request: broken JSON, too large a body, a malformed address
  const { status, expose, type } = err as Error & { status?: number; expose?: boolean; type?: string };
  if (status && status >= 400 && status < 500 && (expose || err instanceof URIError)) {
    const message =
      type === 'entity.parse.failed' ? 'Request body is not valid JSON' : status === 413 ? 'Request is too large' : 'Bad request';
    res.status(status).json({ success: false, message });
    return;
  }

  // Handle upload errors (file too large, too many files, unexpected field)
  if (err.name === 'MulterError') {
    const tooLarge = (err as any).code === 'LIMIT_FILE_SIZE';
    res.status(tooLarge ? 413 : HTTP_STATUS.BAD_REQUEST).json({
      success: false,
      message: tooLarge ? 'File is too large. Please upload a smaller file.' : err.message,
    });
    return;
  }

  // Handle duplicate key errors (raised by the MongoDB driver, not by Mongoose)
  if ((err as any).code === 11000) {
    res.status(HTTP_STATUS.CONFLICT).json({
      success: false,
      message: 'Duplicate entry',
      details: 'A record with this value already exists',
    });
    return;
  }

  // Handle JWT errors
  if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
    // Set cache-control headers to prevent browser caching unauthorized responses
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.status(HTTP_STATUS.UNAUTHORIZED).json({
      success: false,
      message: 'Invalid or expired token',
    });
    return;
  }

  // Default: Internal server error
  const defaultPayload: Record<string, unknown> = {
    success: false,
    message:
      config.nodeEnv === 'production'
        ? 'Internal server error'
        : err.message,
  };
  if (config.nodeEnv === 'development') {
    defaultPayload.stack = err.stack;
  }
  res.status(HTTP_STATUS.INTERNAL_ERROR).json(defaultPayload);
};

