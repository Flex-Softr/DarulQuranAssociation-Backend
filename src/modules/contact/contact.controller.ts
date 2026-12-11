import { Request, Response } from 'express';
import { asyncHandler } from '../common/middleware/async.handler';
import { HTTP_STATUS } from '../../constants';
import { ApiError } from '../common/middleware/error.middleware';
import { ContactMessage } from './contact.model';
import { sendEmail } from '../common/utils/email';
import { config } from '../../config';
import { logger } from '../common/utils/logger';

const escapeHtml = (value: string): string =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export class ContactController {
  /** Public: POST /contact */
  create = asyncHandler(async (req: Request, res: Response) => {
    const { name, email, subject, message } = req.body;
    const doc = await ContactMessage.create({ name, email, subject, message });

    if (config.contactEmail) {
      sendEmail({
        to: config.contactEmail,
        subject: `Website contact: ${String(subject || 'New message').slice(0, 120)}`,
        html: `<p><strong>From:</strong> ${escapeHtml(name)} &lt;${escapeHtml(email)}&gt;</p>
<p><strong>Subject:</strong> ${escapeHtml(subject || '-')}</p>
<p style="white-space:pre-wrap">${escapeHtml(message)}</p>`,
        text: `From: ${name} <${email}>\nSubject: ${subject || '-'}\n\n${message}`,
      }).catch((err) => logger.error('Contact email failed', err instanceof Error ? err.message : err));
    }

    res.status(HTTP_STATUS.CREATED).json({
      success: true,
      data: { id: doc.id },
      message: 'Message sent successfully',
    });
  });

  /** Admin: GET /contact */
  list = asyncHandler(async (req: Request, res: Response) => {
    const { page, limit, status } = req.query as unknown as { page: number; limit: number; status?: string };
    const query = status ? { status } : {};
    const [items, total] = await Promise.all([
      ContactMessage.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      ContactMessage.countDocuments(query),
    ]);
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: items,
      pagination: {
        currentPage: page,
        totalPages: Math.ceil(total / limit) || 1,
        totalItems: total,
        itemsPerPage: limit,
      },
    });
  });

  /** Admin: PATCH /contact/:id/status */
  updateStatus = asyncHandler(async (req: Request, res: Response) => {
    const doc = await ContactMessage.findByIdAndUpdate(
      req.params.id,
      { status: req.body.status },
      { new: true, runValidators: true }
    );
    if (!doc) throw new ApiError(HTTP_STATUS.NOT_FOUND, 'Message not found');
    res.status(HTTP_STATUS.OK).json({ success: true, data: doc });
  });

  /** Admin: DELETE /contact/:id */
  remove = asyncHandler(async (req: Request, res: Response) => {
    const doc = await ContactMessage.findByIdAndDelete(req.params.id);
    if (!doc) throw new ApiError(HTTP_STATUS.NOT_FOUND, 'Message not found');
    res.status(HTTP_STATUS.OK).json({ success: true, message: 'Message deleted' });
  });
}

export const contactController = new ContactController();
