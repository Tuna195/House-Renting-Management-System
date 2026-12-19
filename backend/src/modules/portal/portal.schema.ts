import { z } from 'zod';
import { httpIdSchema } from '../../validation/id.schema';

export const createMaintenanceSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, 'Tiêu đề cần ít nhất 3 ký tự')
    .max(100, 'Tiêu đề không được vượt quá 100 ký tự'),
  description: z.string().trim().max(1000, 'Mô tả tối đa 1000 ký tự').optional(),
  imageUrl: z
    .string()
    .trim()
    .refine(
      (val) => !val || val.startsWith('http://') || val.startsWith('https://') || val.startsWith('data:image/'),
      { message: 'Định dạng ảnh không hợp lệ (hỗ trợ ảnh tải trực tiếp hoặc link web)' },
    )
    .optional()
    .or(z.literal('')),
});

export const portalInvoiceParamsSchema = z.object({
  id: httpIdSchema,
});

export const reportTransferSchema = z.object({
  amount: z.number().int('Số tiền phải là số nguyên').positive('Số tiền phải lớn hơn 0').max(2_147_483_647),
  transferredAt: z.string()
    .datetime({ offset: true, message: 'Thời gian chuyển khoản không hợp lệ' })
    .transform((value) => new Date(value))
    .refine((date) => date.getTime() <= Date.now() + 5 * 60_000, 'Thời gian chuyển khoản không được ở tương lai'),
  note: z.string().trim().max(500, 'Ghi chú tối đa 500 ký tự').optional(),
}).strict();

export type CreateMaintenanceInput = z.infer<typeof createMaintenanceSchema>;
export type ReportTransferInput = z.infer<typeof reportTransferSchema>;
