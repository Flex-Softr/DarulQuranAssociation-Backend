import { Request, Response, NextFunction } from 'express';
import { ZodSchema, ZodError } from 'zod';
import { ApiError } from './error.middleware';
import { HTTP_STATUS } from '../../../constants';
import { normalizeFormBody } from '../utils/form-body';

type Options = {
  /** Body fields that can be emptied: they reach the controller as null instead of being ignored */
  clearable?: string[];
};

const uploadedFieldNames = (req: Request): Set<string> => {
  // A single upload replaces either field, whatever name it was sent under
  if (req.file) return new Set(['media', 'thumbnail']);
  if (Array.isArray(req.files)) return new Set(['images']);
  return new Set(Object.keys(req.files ?? {}));
};

/**
 * Check one part of the request against a Zod schema and replace it with the parsed value.
 */
export const validate =
  (schema: ZodSchema, source: 'body' | 'query' | 'params' = 'body', { clearable }: Options = {}) =>
  (req: Request, _res: Response, next: NextFunction): void => {
    try {
      const input =
        source === 'body' ? normalizeFormBody(req.body ?? {}, uploadedFieldNames(req), clearable) : req[source];
      req[source] = schema.parse(input);
      next();
    } catch (error) {
      if (!(error instanceof ZodError)) {
        next(error);
        return;
      }
      const details = error.errors.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
        received: issue.code === 'invalid_type' ? issue.received : undefined,
      }));
      next(new ApiError(HTTP_STATUS.BAD_REQUEST, 'Validation failed', details));
    }
  };
