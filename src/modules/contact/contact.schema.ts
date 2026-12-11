import { z } from 'zod';
import { CONTACT_STATUS } from './contact.model';

export const createContactMessageSchema = z.object({
  name: z.string().trim().min(2, 'Name is required').max(150),
  email: z.string().trim().email('Invalid email address').max(200),
  subject: z.string().trim().max(200).optional(),
  message: z.string().trim().min(5, 'Message is too short').max(5000),
});

export const updateContactStatusSchema = z.object({
  status: z.enum(CONTACT_STATUS),
});

export const getContactMessagesQuerySchema = z.object({
  page: z
    .string()
    .optional()
    .transform((v) => (v ? parseInt(v, 10) || 1 : 1)),
  limit: z
    .string()
    .optional()
    .transform((v) => Math.min(v ? parseInt(v, 10) || 10 : 10, 100)),
  status: z.enum(CONTACT_STATUS).optional(),
});
