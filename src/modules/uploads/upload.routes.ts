import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { authMiddleware } from '../common/middleware/auth.middleware';
import { roleMiddleware } from '../common/middleware/role.middleware';
import { ROLES } from '../../constants';
import { uploadSingle, getFileUrl, resolveUploadPath } from './upload.middleware';
import { ensureFileOnDisk, persistUploads } from './file-store';
import { asyncHandler } from '../common/middleware/async.handler';
import { userService } from '../users/user.service';
import { HTTP_STATUS } from '../../constants';
import { Request, Response } from 'express';
import { config } from '../../config';

const router = Router();

/**
 * Upload avatar image
 * POST /api/uploads/avatar
 * Requires authentication
 * Stores image and updates user avatar URL
 */
router.post(
  '/avatar',
  authMiddleware,
  roleMiddleware(ROLES.ADMIN, ROLES.EDITOR),
  uploadSingle('avatar'),
  persistUploads,
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.file) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        status: 'error',
        message: 'No file uploaded',
      });
    }

    if (!req.user) {
      // Delete uploaded file if user not authenticated
      fs.unlinkSync(req.file.path);
      return res.status(HTTP_STATUS.UNAUTHORIZED).json({
        status: 'error',
        message: 'Not authenticated',
      });
    }

    // Get file URL
    const fileUrl = getFileUrl(req.file.filename);

    // Update user avatar
  //  await userService.updateUser(req.user.id, { avatar: fileUrl });

    res.status(HTTP_STATUS.OK).json({
      status: 'success',
      data: {
        url: fileUrl,
        filename: req.file.filename,
      },
    });
  })
);

/**
 * Upload general image
 * POST /api/uploads/image
 * Requires authentication
 * Returns file URL for use in other modules
 */
router.post(
  '/image',
  authMiddleware,
  roleMiddleware(ROLES.ADMIN, ROLES.EDITOR),
  uploadSingle('image'),
  persistUploads,
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.file) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        status: 'error',
        message: 'No file uploaded',
      });
    }

    const fileUrl = getFileUrl(req.file.filename);

    res.status(HTTP_STATUS.OK).json({
      status: 'success',
      data: {
        url: fileUrl,
        filename: req.file.filename,
      },
    });
  })
);

/**
 * Serve uploaded files
 * GET /api/uploads/:filename
 * Serves files from uploads directory
 */
router.get('/:filename', asyncHandler(async (req: Request, res: Response) => {
  const filePath = resolveUploadPath(req.params.filename);

  // Security: Prevent directory traversal and access to the private folder
  if (!filePath) {
    return res.status(HTTP_STATUS.FORBIDDEN).json({
      status: 'error',
      message: 'Invalid file path',
    });
  }

  // Check if file exists (restores it from the database copy after a deploy)
  if (!(await ensureFileOnDisk(filePath))) {
    return res.status(HTTP_STATUS.NOT_FOUND).json({
      status: 'error',
      message: 'File not found',
    });
  }

  // Serve as a plain download-safe file: no sniffing, no scripts
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  return res.sendFile(filePath);
}));

export default router;

