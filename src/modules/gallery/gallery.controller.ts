import { Request, Response } from 'express';
import { galleryService } from './gallery.service';
import { ApiError } from '../common/middleware/error.middleware';
import { IGalleryItem } from './gallery.model';
import { HTTP_STATUS } from '../../constants';
import { asyncHandler } from '../common/middleware/async.handler';
import { getFileUrl } from '../uploads/upload.middleware';
import { deleteUnusedFiles } from '../uploads/cleanup';
import { uploadedFiles } from '../uploads/file-store';
import { toUploadsPath } from '../uploads/keep-list';

/** What the API shows of a record */
const presentItem = (galleryItem: IGalleryItem) => ({
  id: galleryItem.id,
  title: galleryItem.title,
  media: galleryItem.media,
  category: galleryItem.category,
  type: galleryItem.type,
  createdAt: galleryItem.createdAt,
  updatedAt: galleryItem.updatedAt,
});

export class GalleryController {
  /**
   * Get all gallery items
   * GET /api/gallery
   */
  getAllGalleryItems = asyncHandler(async (req: Request, res: Response) => {
    const { category, type } = req.query as { category?: string; type?: 'image' | 'video' };

    const galleryItems = await galleryService.getAllGalleryItems({
      ...(category ? { category } : {}),
      ...(type === 'image' || type === 'video' ? { type } : {}),
    });

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: galleryItems.map(presentItem),
    });
  });

  /**
   * Get single gallery item
   * GET /api/gallery/:id
   */
  getGalleryItemById = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const galleryItem = await galleryService.getGalleryItemById(id);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: presentItem(galleryItem),
    });
  });

  /**
   * Create new gallery item
   * POST /api/gallery
   */
  createGalleryItem = asyncHandler(async (req: Request, res: Response) => {
    const { title, media, category, type } = req.body;
    const isImageType = type === 'image';

    const [uploadedFile] = uploadedFiles(req);

    if (isImageType && !uploadedFile) {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'Image file is required for gallery images');
    }

    if (!isImageType && uploadedFile) {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'Video items must provide a media URL instead of a file');
    }

    if (!isImageType && !media) {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'Media URL is required for video items');
    }

    const mediaUrl = isImageType && uploadedFile ? getFileUrl(uploadedFile.filename) : media;

    const galleryItem = await galleryService.createGalleryItem({
      title,
      media: mediaUrl!,
      category,
      type,
    });

    res.status(HTTP_STATUS.CREATED).json({
      success: true,
      data: presentItem(galleryItem),
    });
  });

  /**
   * Update gallery item
   * PUT /api/gallery/:id
   */
  updateGalleryItem = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const { title, media, category, type } = req.body;

    const [uploadedFile] = uploadedFiles(req);

    const typeToUse = (type as 'image' | 'video' | undefined) ?? (uploadedFile ? 'image' : undefined);
    let mediaUrl: string | undefined;

    if (typeToUse === 'video') {
      if (uploadedFile) {
        throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'Video items must provide a media URL instead of a file');
      }
      if (typeof media === 'string' && media.trim().length > 0) {
        mediaUrl = media;
      }
    } else {
      if (uploadedFile) {
        mediaUrl = getFileUrl(uploadedFile.filename);
      } else if (typeof media === 'string' && media.trim().length > 0) {
        // The editor sends the current picture back as a full address; store it the way uploads are stored
        mediaUrl = toUploadsPath(media);
      }
    }

    const previous = await galleryService.getGalleryItemById(id);
    const galleryItem = await galleryService.updateGalleryItem(id, {
      ...(title && { title }),
      ...(mediaUrl && { media: mediaUrl }),
      ...(category && { category }),
      ...(type && { type }),
    });
    deleteUnusedFiles([previous.media], [galleryItem.media]);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: presentItem(galleryItem),
    });
  });

  /**
   * Delete gallery item
   * DELETE /api/gallery/:id
   */
  deleteGalleryItem = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const galleryItem = await galleryService.deleteGalleryItem(id);
    deleteUnusedFiles([galleryItem.media]);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      message: 'Gallery item deleted successfully',
    });
  });
}

export const galleryController = new GalleryController();

