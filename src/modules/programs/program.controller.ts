import { Request, Response } from 'express';
import { programService } from './program.service';
import { ApiError } from '../common/middleware/error.middleware';
import { IProgram } from './program.model';
import { HTTP_STATUS } from '../../constants';
import { asyncHandler } from '../common/middleware/async.handler';
import { getFileUrl } from '../uploads/upload.middleware';
import { deleteUnusedFiles } from '../uploads/cleanup';
import { parseKeepList } from '../uploads/keep-list';
import { ListProgramsQuery } from './program.schema';

/** What the API shows of a record */
const presentProgram = (program: IProgram) => ({
  id: program.id,
  title: program.title,
  subtitle: program.subtitle,
  thumbnail: program.thumbnail,
  video: program.video,
  description: program.description,
  media: program.media,
  slug: program.slug,
  area: program.area,
  duration: program.duration,
  beneficiary: program.beneficiary,
  expenseCategory: program.expenseCategory,
  projectGoalsAndObjectives: program.projectGoalsAndObjectives,
  activities: program.activities,
  createdAt: program.createdAt,
  updatedAt: program.updatedAt,
});

export class ProgramController {
  /**
   * Get all programs
   * GET /api/programs
   * Query params: page, limit, sort, order, search
   */
  getAllPrograms = asyncHandler(async (req: Request, res: Response) => {
    const { page, limit, sort, order, search, searchTerm } = req.query as unknown as ListProgramsQuery;
    const result = await programService.getAllPrograms({ search: search ?? searchTerm }, { page, limit, sort, order });

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.data.map((program) => ({
        id: program.id,
        title: program.title,
        subtitle: program.subtitle,
        description: program.description,
        thumbnail: program.thumbnail,
        slug: program.slug,
        createdAt: program.createdAt,
        updatedAt: program.updatedAt,
      })),
      pagination: result.pagination,
    });

});

  /**
   * Get single program by ID
   * GET /api/programs/:id
   */
  getProgramById = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const program = await programService.getProgramById(id);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: presentProgram(program),
    });
  });

  /**
   * Get single program by slug
   * GET /api/programs/slug/:slug
   */
  getProgramBySlug = asyncHandler(async (req: Request, res: Response) => {
    const { slug } = req.params;
    const program = await programService.getProgramBySlug(slug);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: presentProgram(program),
    });
  });

  /**
   * Create new program
   * POST /api/programs
   */
  createProgram = asyncHandler(async (req: Request, res: Response) => {
    const {
      title,
      subtitle,
      video,
      description,
      slug,
      area,
      duration,
      beneficiary,
      expenseCategory,
      projectGoalsAndObjectives,
      activities,
    } = req.body;

    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;

    // Handle thumbnail file upload
    let thumbnailUrl: string | undefined;
    if (files?.thumbnail && files.thumbnail.length > 0) {
      thumbnailUrl = getFileUrl(files.thumbnail[0].filename);
    } else if (req.body.thumbnail && typeof req.body.thumbnail === 'string') {
      thumbnailUrl = req.body.thumbnail;
    } else {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'Thumbnail is required (file or URL)');
    }

    // Handle media file uploads
    let mediaUrls: string[] = [];
    if (files?.media && files.media.length > 0) {
      mediaUrls = files.media.map((file) => getFileUrl(file.filename));
    } else if (req.body.media && Array.isArray(req.body.media)) {
      mediaUrls = req.body.media;
    }

    if (mediaUrls.length === 0) {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'At least one media image is required (files or URLs)');
    }

    const program = await programService.createProgram({
      title,
      subtitle,
      thumbnail: thumbnailUrl!,
      video,
      description, // Preserve line breaks
      media: mediaUrls,
      slug,
      area: area || null,
      duration: duration || null,
      beneficiary: beneficiary || [],
      expenseCategory: expenseCategory || [],
      projectGoalsAndObjectives: projectGoalsAndObjectives || [],
      activities: activities || [],
    });

    res.status(HTTP_STATUS.CREATED).json({
      success: true,
      data: presentProgram(program),
    });
  });

  /**
   * Update program
   * PUT /api/programs/:id
   */
  updateProgram = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const {
      title,
      subtitle,
      video,
      description,
      slug,
      area,
      duration,
      beneficiary,
      expenseCategory,
      projectGoalsAndObjectives,
      activities,
      existingMedia,
    } = req.body;

    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;

    const previous = await programService.getProgramById(id);

    const updates: {
      title?: string;
      subtitle?: string;
      thumbnail?: string;
      video?: string;
      description?: string;
      media?: string[];
      slug?: string;
      area?: string | null;
      duration?: string | null;
      beneficiary?: string[];
      expenseCategory?: string[];
      projectGoalsAndObjectives?: string[];
      activities?: string[];
    } = {};

    if (title) updates.title = title;
    if (subtitle) updates.subtitle = subtitle;
    if (video) updates.video = video;
    if (description) updates.description = description;
    if (slug) updates.slug = slug;
    if (area !== undefined) updates.area = area || null;
    if (duration !== undefined) updates.duration = duration || null;
    if (beneficiary !== undefined) updates.beneficiary = beneficiary;
    if (expenseCategory !== undefined) updates.expenseCategory = expenseCategory;
    if (projectGoalsAndObjectives !== undefined) updates.projectGoalsAndObjectives = projectGoalsAndObjectives;
    if (activities !== undefined) updates.activities = activities;

    // Thumbnail: update only if a new file is uploaded (same behavior as blog PUT)
    if (files?.thumbnail && files.thumbnail.length > 0) {
      updates.thumbnail = getFileUrl(files.thumbnail[0].filename);
    }
    // If a string (URL) is provided in body, keep existing (no change) to match blog behavior

    // The final list is the stored images the editor kept, then the new uploads
    const mediaToKeep = parseKeepList(existingMedia, 'existingMedia');

    // Collect new uploaded files (accept both 'media' and alias 'image')
    const uploadedMedia = (files?.media ?? []) as Express.Multer.File[];
    const uploadedAlias = (files?.image ?? []) as Express.Multer.File[];
    const allNewFiles = [...uploadedMedia, ...uploadedAlias];
    const uploadedUrls = allNewFiles.map((file) => getFileUrl(file.filename));

    // Apply final media list only if any signal is provided
    if (existingMedia !== undefined || uploadedUrls.length > 0) {
      updates.media = [...mediaToKeep, ...uploadedUrls];
    }

    const program = await programService.updateProgram(id, updates);
    deleteUnusedFiles([previous.thumbnail, ...previous.media], [program.thumbnail, ...program.media]);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: presentProgram(program),
    });
  });

  /**
   * Delete program
   * DELETE /api/programs/:id
   */
  deleteProgram = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;

    const program = await programService.deleteProgram(id);
    deleteUnusedFiles([program.thumbnail, ...program.media]);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      message: 'Program deleted successfully',
    });
  });
}

export const programController = new ProgramController();

