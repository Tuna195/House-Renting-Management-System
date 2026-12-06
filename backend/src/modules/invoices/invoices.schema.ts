import { InvoiceItemType, InvoiceStatus } from '@prisma/client';
import { z } from 'zod';
import { databaseIdSchema, httpIdSchema } from '../../validation/id.schema';

const periodSchema = z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/, 'Kỳ phải có định dạng YYYY-MM');
const MAX_MONEY = 2_147_483_647;
const moneySchema = z.number().int('Số tiền phải là số nguyên').min(-MAX_MONEY).max(MAX_MONEY);
const dateTimeSchema = z.string().datetime({ offset: true, message: 'Thời gian không hợp lệ' }).transform((value) => new Date(value));
const noteSchema = z.string().trim().max(500, 'Ghi chú tối đa 500 ký tự');

export const generateInvoicesSchema = z.object({
  buildingId: databaseIdSchema,
  period: periodSchema,
}).strict();

export const invoiceFiltersSchema = z.object({
  buildingId: httpIdSchema.optional(),
  period: periodSchema.optional(),
  status: z.nativeEnum(InvoiceStatus).optional(),
}).strict();

const invoiceItemSchema = z.object({
  type: z.nativeEnum(InvoiceItemType),
  description: z.string().trim().min(1, 'Nhập mô tả khoản').max(255),
  quantity: z.number().finite().positive('Số lượng phải lớn hơn 0').max(1_000_000),
  unitPrice: moneySchema,
  amount: moneySchema,
}).strict().superRefine((item, ctx) => {
  // DISCOUNT luôn âm như billing.ts lập; các khoản khác không âm.
  const discount = item.type === 'DISCOUNT';
  if (discount ? item.amount >= 0 : item.amount < 0) {
    ctx.addIssue({ code: 'custom', path: ['amount'], message: discount ? 'Giảm trừ phải là số âm' : 'Số tiền không được âm' });
  }
  if (discount ? item.unitPrice >= 0 : item.unitPrice < 0) {
    ctx.addIssue({ code: 'custom', path: ['unitPrice'], message: discount ? 'Giảm trừ phải là số âm' : 'Đơn giá không được âm' });
  }
});

export const updateDraftSchema = z.object({
  items: z.array(invoiceItemSchema).min(1, 'Hóa đơn cần ít nhất 1 khoản').max(100),
  dueDate: dateTimeSchema.optional(),
  note: noteSchema.nullable().optional(),
}).strict();

export const recordPaymentSchema = z.object({
  amount: z.number().int('Số tiền phải là số nguyên').positive('Số tiền phải lớn hơn 0').max(MAX_MONEY),
  method: z.enum(['CASH', 'BANK_TRANSFER']),
  paidAt: dateTimeSchema.optional(),
  note: noteSchema.optional(),
}).strict();

export const cancelInvoiceSchema = z.object({ note: noteSchema.optional() }).strict().default({});

export const invoiceParamsSchema = z.object({ id: httpIdSchema });
export type GenerateInvoicesInput = z.infer<typeof generateInvoicesSchema>;
export type InvoiceFilters = z.infer<typeof invoiceFiltersSchema>;
export type UpdateDraftInput = z.infer<typeof updateDraftSchema>;
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;
export type CancelInvoiceInput = z.infer<typeof cancelInvoiceSchema>;
