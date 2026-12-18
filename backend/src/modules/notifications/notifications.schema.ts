import { z } from 'zod';
import { httpIdSchema } from '../../validation/id.schema';

export const notificationListQuerySchema = z.object({
  group: z.enum(['INVOICE', 'OVERDUE', 'MAINTENANCE']).optional(),
  buildingId: httpIdSchema.optional(),
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Kỳ phải có định dạng YYYY-MM').optional(),
  unread: z.literal('1').transform(() => true).optional(),
  page: httpIdSchema.default('1'),
  pageSize: z.enum(['10', '20', '50']).default('20').transform(Number),
}).strict();

export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;

/** Kênh ngoài app cần khách chủ động đồng ý (opt-in); thông báo trong app gắn với hợp đồng nên không cần bật. */
export const OPTIONAL_CONSENTS = ['WEB_PUSH_REMINDER', 'EMAIL_REMINDER'] as const;
export const consentUpdateSchema = z.object({ purpose: z.enum(OPTIONAL_CONSENTS), granted: z.boolean() }).strict();
export type ConsentUpdate = z.infer<typeof consentUpdateSchema>;
