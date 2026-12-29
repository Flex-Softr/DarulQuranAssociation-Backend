import { Request, Response } from 'express';
import { heroImageService } from './hero-image.service';
import { ApiError } from '../common/middleware/error.middleware';
import { IHeroImage } from './hero-image.model';
import { HTTP_STATUS } from '../../constants';
import { asyncHandler } from '../common/middleware/async.handler';
import { getFileUrl } from '../uploads/upload.middleware';
import { deleteUnusedFiles } from '../uploads/cleanup';
import { uploadedFiles } from '../uploads/file-store';

/** What the API shows of a record */
const presentHeroImage = (heroImage: IHeroImage) => ({
  id: heroImage.id,
  image: heroImage.image,
  title: heroImage.title,
  description: heroImage.description,
  order: heroImage.order,
  isActive: heroImage.isActive,
  createdAt: heroImage.createdAt,
  updatedAt: heroImage.updatedAt,
});

export class HeroImageController {
  /**
   * Get all hero images
   * GET /api/hero-images
   * Query params: ?isActive=true
   */
  getAllHeroImages = asyncHandler(async (req: Request, res: Response) => {
    const isActive = req.query.isActive === 'true' ? true : req.query.isActive === 'false' ? false : undefined;

    const heroImages = await heroImageService.getAllHeroImages(isActive);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: heroImages.map(presentHeroImage),
    });
  });

  /**
   * Get single hero image
   * GET /api/hero-images/:id
   */
  getHeroImageById = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const heroImage = await heroImageService.getHeroImageById(id);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: presentHeroImage(heroImage),
    });
  });

  /**
   * Create new hero image
   * POST /api/hero-images
   */
  createHeroImage = asyncHandler(async (req: Request, res: Response) => {
    const { title, description, order, isActive } = req.body;
    const [file] = uploadedFiles(req);

    if (!file) {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'Image file is required');
    }

    const imageUrl = getFileUrl(file.filename);

    const heroImage = await heroImageService.createHeroImage({
      image: imageUrl,
      title: title || undefined,
      description: description || undefined,
      order: order ? parseInt(order, 10) : 0,
      isActive: isActive !== undefined ? isActive === 'true' || isActive === true : true,
    });

    res.status(HTTP_STATUS.CREATED).json({
      success: true,
      data: presentHeroImage(heroImage),
      message: 'Hero image created successfully',
    });
  });

  /**
   * Update hero image
   * PUT /api/hero-images/:id
   */
  updateHeroImage = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const { title, description, order, isActive } = req.body;
    const [file] = uploadedFiles(req);

    const previous = await heroImageService.getHeroImageById(id);

    const updates: {
      image?: string;
      title?: string | null;
      description?: string | null;
      order?: number;
      isActive?: boolean;
    } = {};

    if (file) {
      updates.image = getFileUrl(file.filename);
    }

    if (title !== undefined) updates.title = title || null;
    if (description !== undefined) updates.description = description || null;
    if (order !== undefined) updates.order = parseInt(order, 10);
    if (isActive !== undefined) updates.isActive = isActive === 'true' || isActive === true;

    const heroImage = await heroImageService.updateHeroImage(id, updates);
    deleteUnusedFiles([previous.image], [heroImage.image]);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: presentHeroImage(heroImage),
      message: 'Hero image updated successfully',
    });
  });

  /**
   * Delete hero image
   * DELETE /api/hero-images/:id
   */
  deleteHeroImage = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;

    const heroImage = await heroImageService.deleteHeroImage(id);
    deleteUnusedFiles([heroImage.image]);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      message: 'Hero image deleted successfully',
    });
  });
}

export const heroImageController = new HeroImageController();

