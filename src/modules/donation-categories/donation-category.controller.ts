import { Request, Response } from 'express';
import { donationCategoryService } from './donation-category.service';
import { ApiError } from '../common/middleware/error.middleware';
import { IDonationCategory } from './donation-category.model';
import { HTTP_STATUS } from '../../constants';
import { asyncHandler } from '../common/middleware/async.handler';
import { getFileUrl } from '../uploads/upload.middleware';
import { deleteUnusedFiles } from '../uploads/cleanup';

/** Positive amounts, or null when there are none */
const parseAmounts = (value: unknown): number[] | null => {
  if (!Array.isArray(value) || value.length === 0) return null;
  const amounts = value.map(Number);
  if (amounts.some((amount) => !(amount > 0))) {
    throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'All amounts must be positive numbers');
  }
  return amounts;
};

/** What the API shows of a record */
const presentCategory = (category: IDonationCategory) => ({
  id: category.id,
  title: category.title,
  subtitle: category.subtitle,
  video: category.video,
  description: category.description,
  slug: category.slug,
  expenseCategory: category.expenseCategory,
  thumbnail: category.thumbnail,
  daily: category.daily,
  monthly: category.monthly,
  amount: category.amount,
  formTitle: category.formTitle,
  formDescription: category.formDescription,
  createdAt: category.createdAt,
  updatedAt: category.updatedAt,
});

export class DonationCategoryController {
  /**
   * Get all donation categories
   * GET /api/donation-categories
   */
  getAllDonationCategories = asyncHandler(async (req: Request, res: Response) => {
    const categories = await donationCategoryService.getAllDonationCategories();

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: categories.map(presentCategory),
    });
  });

  /**
   * Get single donation category by ID
   * GET /api/donation-categories/:id
   */
  getDonationCategoryById = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const category = await donationCategoryService.getDonationCategoryById(id);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: presentCategory(category),
    });
  });

  /**
   * Get single donation category by slug
   * GET /api/donation-categories/slug/:slug
   */
  getDonationCategoryBySlug = asyncHandler(async (req: Request, res: Response) => {
    const { slug } = req.params;
    const category = await donationCategoryService.getDonationCategoryBySlug(slug);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: presentCategory(category),
    });
  });

  /**
   * Create new donation category
   * POST /api/donation-categories
   */
  createDonationCategory = asyncHandler(async (req: Request, res: Response) => {
    const {
      title,
      subtitle,
      video,
      description,
      slug,
      expenseCategory,
      daily,
      monthly,
      amount,
      formTitle,
      formDescription,
    } = req.body;

    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;

    // Handle thumbnail file upload
    const uploadedThumb =
      (files && files.thumbnail && files.thumbnail[0]) ||
      (files && files.image && files.image[0]);
    if (!uploadedThumb) {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'Thumbnail is required as an uploaded file');
    }
    const thumbnailUrl = getFileUrl(uploadedThumb.filename);

    const category = await donationCategoryService.createDonationCategory({
      title,
      subtitle,
      video,
      description, // Preserve line breaks
      slug,
      expenseCategory,
      thumbnail: thumbnailUrl,
      daily: parseAmounts(daily),
      monthly: parseAmounts(monthly),
      amount: parseAmounts(amount),
      formTitle,
      formDescription,
    });

    res.status(HTTP_STATUS.CREATED).json({
      success: true,
      data: presentCategory(category),
    });
  });

  /**
   * Update donation category
   * PUT /api/donation-categories/:id
   */
  updateDonationCategory = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const {
      title,
      subtitle,
      video,
      description,
      slug,
      expenseCategory,
      daily,
      monthly,
      amount,
      formTitle,
      formDescription,
    } = req.body;

    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;

    const previous = await donationCategoryService.getDonationCategoryById(id);

    const updates: {
      title?: string;
      subtitle?: string;
      video?: string;
      description?: string;
      slug?: string;
      expenseCategory?: string[];
      thumbnail?: string;
      daily?: number[] | null;
      monthly?: number[] | null;
      amount?: number[] | null;
      formTitle?: string;
      formDescription?: string;
    } = {};

    if (title) updates.title = title;
    if (subtitle) updates.subtitle = subtitle;
    if (video) updates.video = video;
    if (description) updates.description = description; // Preserve line breaks
    if (slug) updates.slug = slug;
    if (expenseCategory) updates.expenseCategory = expenseCategory;
    if (formTitle) updates.formTitle = formTitle;
    if (formDescription) updates.formDescription = formDescription;

    // Handle thumbnail: only update if a new file is uploaded (mirror blog PUT behavior)
    const newThumbnail = files?.thumbnail?.[0] ?? files?.image?.[0];
    if (newThumbnail) updates.thumbnail = getFileUrl(newThumbnail.filename);
    // If string (URL) is provided, don't update - keep existing value

    if (daily !== undefined) updates.daily = parseAmounts(daily);
    if (monthly !== undefined) updates.monthly = parseAmounts(monthly);
    if (amount !== undefined) updates.amount = parseAmounts(amount);

    const category = await donationCategoryService.updateDonationCategory(id, updates);
    deleteUnusedFiles([previous.thumbnail], [category.thumbnail]);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: presentCategory(category),
    });
  });

  /**
   * Delete donation category
   * DELETE /api/donation-categories/:id
   */
  deleteDonationCategory = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;

    const category = await donationCategoryService.deleteDonationCategory(id);
    deleteUnusedFiles([category.thumbnail]);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      message: 'Donation category deleted successfully',
    });
  });
}

export const donationCategoryController = new DonationCategoryController();

