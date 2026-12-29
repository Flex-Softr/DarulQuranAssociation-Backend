import fs from 'fs';
import path from 'path';
import { Request, Response, NextFunction } from 'express';
import { logger } from '../common/utils/logger';
import { removeStoredFile, uploadedFiles } from './file-store';
import { deleteUploadedFile } from './upload.middleware';

type Url = string | null | undefined;

const fileName = (url: string): string => path.basename(url.split(/[?#]/)[0]);

/**
 * Delete the files a record no longer uses. Call it after the database was updated,
 * with every file address of the record before and after (nothing after a delete).
 */
export const deleteUnusedFiles = (before: Url[], after: Url[] = []): void => {
  const used = new Set(after.filter((url): url is string => Boolean(url)).map(fileName));
  const unused = new Set(before.filter((url): url is string => Boolean(url) && !used.has(fileName(url as string))));
  unused.forEach((url) => deleteUploadedFile(url));
};

/** Express middleware: when a request fails, the files it uploaded belong to no record, so remove them */
export const discardFailedUploads = (req: Request, res: Response, next: NextFunction): void => {
  res.on('finish', () => {
    if (res.statusCode < 400) return;
    for (const file of uploadedFiles(req)) {
      fs.promises.rm(file.path, { force: true }).catch((error) => logger.error('Could not remove upload:', error));
      void removeStoredFile(file.path);
    }
  });
  next();
};
