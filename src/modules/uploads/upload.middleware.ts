// eslint-disable-next-line @typescript-eslint/no-require-imports
const multer = require('multer');
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { Request } from 'express';
import { config } from '../../config';
import { ApiError } from '../common/middleware/error.middleware';
import { HTTP_STATUS } from '../../constants';
import { removeStoredFile } from './file-store';

// Ensure upload directory exists
const uploadDir = path.resolve(process.cwd(), config.upload.dir);
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

export const privateUploadDir = path.join(uploadDir, 'private');
if (!fs.existsSync(privateUploadDir)) {
  fs.mkdirSync(privateUploadDir, { recursive: true });
}

/**
 * Server-generated file name: never reuse the client's name, only a
 * lower-cased extension that already passed the file filter.
 */
const safeFilename = (file: Express.Multer.File): string => {
  const ext = path.extname(file.originalname).toLowerCase();
  return `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`;
};

// Configure multer storage (public files: images shown on the site)
const storage = multer.diskStorage({
  destination: (_req: Request, _file: Express.Multer.File, cb: (error: Error | null, destination: string) => void) => {
    cb(null, uploadDir);
  },
  filename: (_req: Request, file: Express.Multer.File, cb: (error: Error | null, filename: string) => void) => {
    cb(null, safeFilename(file));
  },
});

// Private storage (payment documents): not reachable through /uploads
const privateStorage = multer.diskStorage({
  destination: (_req: Request, _file: Express.Multer.File, cb: (error: Error | null, destination: string) => void) => {
    cb(null, privateUploadDir);
  },
  filename: (_req: Request, file: Express.Multer.File, cb: (error: Error | null, filename: string) => void) => {
    cb(null, safeFilename(file));
  },
});

type FileFilterCb = (error: Error | null, acceptFile: boolean) => void;

/**
 * Build a filter that requires BOTH an allowed extension AND a MIME type that
 * matches that extension. (Previously either one was enough, which let
 * e.g. evil.html through with Content-Type: image/jpeg.)
 */
const makeFilter =
  (allowed: Record<string, string[]>, message: string) =>
  (_req: Request, file: Express.Multer.File, cb: FileFilterCb): void => {
    const ext = path.extname(file.originalname).toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    const mimes = allowed[ext];
    if (mimes && mimes.includes(mime)) {
      cb(null, true);
      return;
    }
    cb(new ApiError(HTTP_STATUS.BAD_REQUEST, message) as unknown as Error, false);
  };

// Images only. SVG is NOT allowed (it can carry scripts).
const IMAGE_TYPES: Record<string, string[]> = {
  '.jpg': ['image/jpeg', 'image/jpg', 'image/pjpeg'],
  '.jpeg': ['image/jpeg', 'image/jpg', 'image/pjpeg'],
  '.png': ['image/png'],
  '.gif': ['image/gif'],
  '.webp': ['image/webp'],
  // iPhone photos. Some browsers do not know the type. They are converted to JPEG (see heic.ts).
  '.heic': ['image/heic', 'image/heif', 'application/octet-stream'],
  '.heif': ['image/heic', 'image/heif', 'application/octet-stream'],
};

const fileFilter = makeFilter(IMAGE_TYPES, 'Only JPG, PNG, GIF, WEBP or HEIC images are allowed');

// Volunteer profile images (no GIF or WEBP)
const volunteerProfileImageFilter = makeFilter(
  {
    '.jpg': IMAGE_TYPES['.jpg'],
    '.jpeg': IMAGE_TYPES['.jpeg'],
    '.png': IMAGE_TYPES['.png'],
    '.heic': IMAGE_TYPES['.heic'],
    '.heif': IMAGE_TYPES['.heif'],
  },
  'Profile image must be JPEG, JPG, PNG, HEIC, or HEIF format'
);

const extensionMimeMap: Record<string, string[]> = {
  '.pdf': ['application/pdf'],
  '.jpg': IMAGE_TYPES['.jpg'],
  '.jpeg': IMAGE_TYPES['.jpeg'],
  '.png': ['image/png'],
};

const memberDocTypes: Record<string, string[]> = {};
config.memberApplication.documentUpload.allowedFileTypes
  .map((ext) => (ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`))
  .forEach((ext) => {
    if (extensionMimeMap[ext]) memberDocTypes[ext] = extensionMimeMap[ext];
  });
if (Object.keys(memberDocTypes).length === 0) {
  Object.assign(memberDocTypes, extensionMimeMap);
}

const memberPaymentDocumentFilter = makeFilter(
  memberDocTypes,
  `Payment document must be one of: ${Object.keys(memberDocTypes).join(', ')}`
);

// Configure multer
export const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB max file size
  },
});

// Configure multer for volunteer profile images (3MB limit, HEIC/HEIF support)
export const uploadVolunteerProfileImage = multer({
  storage,
  fileFilter: volunteerProfileImageFilter,
  limits: {
    fileSize: 3 * 1024 * 1024, // 3MB max file size
  },
});

// Configure multer for member payment documents
export const uploadMemberPaymentDocument = multer({
  storage: privateStorage,
  fileFilter: memberPaymentDocumentFilter,
  limits: {
    fileSize: config.memberApplication.documentUpload.maxFileSize,
  },
});

// Middleware for single file upload
export const uploadSingle = (fieldName: string) => upload.single(fieldName);

// Middleware for multiple file uploads
export const uploadMultiple = (fieldName: string, maxCount = 10) =>
  upload.array(fieldName, maxCount);

/**
 * Helper to get file URL from file path
 * In production, replace with S3/CDN URL
 */
export const getFileUrl = (filename: string): string => {
  // For local development: serve from /api/uploads endpoint
  // In production: return S3/CDN URL
  return `/uploads/${filename}`;
};

/**
 * URL stored for a private member payment document (served only to admins)
 */
export const getPrivateDocumentUrl = (filename: string): string => `/api/v1/members/documents/${filename}`;

/**
 * Resolve a stored file URL/path to an absolute path INSIDE the given directory.
 * Only the last path segment is used, so "../" tricks can never escape the folder.
 * Returns null when nothing safe can be resolved.
 */
export const resolveUploadPath = (fileUrl: string | undefined | null, baseDir: string = uploadDir): string | null => {
  if (!fileUrl || typeof fileUrl !== 'string') return null;
  let pathname = fileUrl;
  try {
    pathname = new URL(fileUrl, 'http://local').pathname;
  } catch {
    // keep raw value
  }
  const name = path.basename(decodeURIComponent(pathname));
  if (!name || name === '.' || name === '..' || !/^[\w.\-]+$/.test(name)) return null;
  const resolvedBase = path.resolve(baseDir);
  const full = path.resolve(resolvedBase, name);
  if (path.dirname(full) !== resolvedBase) return null;
  return full;
};

/**
 * Delete a previously uploaded file (best effort, never outside the upload folder)
 */
export const deleteUploadedFile = (fileUrl: string | undefined | null, baseDir: string = uploadDir): void => {
  // Only touch files we serve ourselves
  if (!fileUrl || !/\/(api\/(v1\/)?)?uploads\/|\/members\/documents\//.test(fileUrl)) return;
  const full = resolveUploadPath(fileUrl, baseDir);
  if (!full) return;
  void removeStoredFile(full);
  if (!fs.existsSync(full)) return;
  fs.unlink(full, (err) => {
    if (err) {
      // eslint-disable-next-line no-console
      console.error('Error deleting uploaded file:', err.message);
    }
  });
};
