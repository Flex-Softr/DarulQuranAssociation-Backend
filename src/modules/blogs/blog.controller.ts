import { Request, Response } from 'express';
import { blogService } from './blog.service';
import { ApiError } from '../common/middleware/error.middleware';
import { IBlog } from './blog.model';
import { HTTP_STATUS } from '../../constants';
import { asyncHandler } from '../common/middleware/async.handler';
import { getFileUrl } from '../uploads/upload.middleware';
import { deleteUnusedFiles } from '../uploads/cleanup';
import { parseKeepList } from '../uploads/keep-list';

/** What the API shows of a record */
const presentBlog = (blog: IBlog) => ({
  id: blog.id,
  title: blog.title,
  excerpt: blog.excerpt,
  date: blog.date,
  thumbnail: blog.thumbnail,
  images: blog.images,
  fullContent: blog.fullContent,
  createdAt: blog.createdAt,
  updatedAt: blog.updatedAt,
});

export class BlogController {
  /**
   * Get all blogs
   * GET /api/blogs
   */
  getAllBlogs = asyncHandler(async (req: Request, res: Response) => {
    const blogs = await blogService.getAllBlogs();

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: blogs.map(presentBlog),
    });
  });

  /**
   * Get single blog
   * GET /api/blogs/:id
   */
  getBlogById = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const blog = await blogService.getBlogById(id);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: presentBlog(blog),
    });
  });

  /**
   * Create new blog
   * POST /api/blogs
   */
  createBlog = asyncHandler(async (req: Request, res: Response) => {
    const { title, excerpt, date, thumbnail, images, fullContent } = req.body;
    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;

    // Handle images file uploads
    let imageUrls: string[] = [];
    const uploadedImages =
      files?.images ?? [];
    const uploadedImageAlias =
      files?.image ?? [];

    const allUploads = [...uploadedImages, ...uploadedImageAlias];

    if (allUploads.length > 0) {
      imageUrls = allUploads.map((file) => getFileUrl(file.filename));
    } else if (images && Array.isArray(images)) {
      imageUrls = images;
    }

    if (imageUrls.length === 0) {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'At least one image is required (files)');
    }

    // Handle thumbnail file upload (fallback to first image if not provided)
    let thumbnailUrl: string | undefined;
    if (files?.thumbnail && files.thumbnail.length > 0) {
      thumbnailUrl = getFileUrl(files.thumbnail[0].filename);
    } else if (thumbnail && typeof thumbnail === 'string' && thumbnail.trim().length > 0) {
      thumbnailUrl = thumbnail;
    } else {
      // Fallback: use first image as thumbnail when not explicitly provided
      thumbnailUrl = imageUrls[0];
    }

    const blog = await blogService.createBlog({
      title,
      excerpt,
      date,
      thumbnail: thumbnailUrl,
      images: imageUrls,
      fullContent,
    });

    res.status(HTTP_STATUS.CREATED).json({
      success: true,
      data: presentBlog(blog),
    });
  });

  /**
   * Update blog
   * PUT /api/blogs/:id
   */
  updateBlog = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const { title, excerpt, date, existingImages, fullContent } = req.body;
    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
    const updates: {
      title?: string;
      excerpt?: string;
      date?: string;
      thumbnail?: string;
      images?: string[];
      fullContent?: string;
    } = {};

    if (title) updates.title = title;
    if (excerpt) updates.excerpt = excerpt;
    if (date) updates.date = date;
    if (fullContent) updates.fullContent = fullContent;

    // Handle thumbnail per contract: keep existing unless a new file is uploaded
    if (files?.thumbnail && files.thumbnail.length > 0) {
      updates.thumbnail = getFileUrl(files.thumbnail[0].filename);
    }

    // The final list is the stored images the editor kept, then the new uploads
    const imagesToKeep = parseKeepList(existingImages, 'existingImages');

    // New uploaded files (accept both 'images' and alias 'image')
    const uploadedImages = (files?.images ?? []) as Express.Multer.File[];
    const uploadedAlias = (files?.image ?? []) as Express.Multer.File[];
    const allNewFiles = [...uploadedImages, ...uploadedAlias];
    const uploadedUrls = allNewFiles.map((file) => getFileUrl(file.filename));

    // Final images per contract
    if (existingImages !== undefined || uploadedUrls.length > 0) {
      updates.images = [...imagesToKeep, ...uploadedUrls];
    }

    const previous = await blogService.getBlogById(id);
    const blog = await blogService.updateBlog(id, updates);
    deleteUnusedFiles([previous.thumbnail, ...previous.images], [blog.thumbnail, ...blog.images]);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: presentBlog(blog),
    });
  });

  /**
   * Delete blog
   * DELETE /api/blogs/:id
   */
  deleteBlog = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const blog = await blogService.deleteBlog(id);
    deleteUnusedFiles([blog.thumbnail, ...blog.images]);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      message: 'Blog deleted successfully',
    });
  });
}

export const blogController = new BlogController();

