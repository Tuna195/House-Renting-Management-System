import { InvoiceItemType, InvoiceStatus } from '@prisma/client';
import { z } from 'zod';
import { databaseIdSchema, httpIdSchema } from '../../validation/id.schema';
import { floorQuerySchema } from '../rooms/rooms.schema';

const periodSchema = z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/, 'Kỳ phải có định dạng YYYY-MM');
const MAX_MONEY = 2_147_483_647;
const moneySchema = z.number().int('Số tiền phải là số nguyên').min(-MAX_MONEY).max(MAX_MONEY);
const dateTimeSchema = z.string().datetime({ offset: true, message: 'Thời gian không hợp lệ' }).transform((value) => new Date(value));
const noteSchema = z.string().trim().max(500, 'Ghi chú tối đa 500 ký tự');

/** Phạm vi 1 tòa nhà + kỳ: dùng cho phát hành lô và payload tạo hóa đơn kiểu cũ. */
export const buildingPeriodSchema = z.object({
  buildingId: databaseIdSchema,
  period: periodSchema,
}).strict();

const scopes = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('ROOM'), roomId: databaseIdSchema, period: periodSchema }).strict(),
  z.object({ scope: z.literal('ROOMS'), roomIds: z.array(databaseIdSchema).min(1, 'Chọn ít nhất 1 phòng').max(500), period: periodSchema }).strict(),
  z.object({ scope: z.literal('BUILDING'), buildingId: databaseIdSchema, period: periodSchema }).strict(),
  z.object({ scope: z.literal('ALL_BUILDINGS'), period: periodSchema }).strict(),
]);

// Payload cũ { buildingId, period } không có scope được hiểu là BUILDING.
export const generateInvoicesSchema = z.preprocess(
  (body) => (body && typeof body === 'object' && !('scope' in body) ? { ...body, scope: 'BUILDING' } : body),
  scopes,
);

export const invoiceFiltersSchema = buildingPeriodSchema.extend({
  buildingId: httpIdSchema.optional(),
  status: z.union([z.nativeEnum(InvoiceStatus), z.enum(['ACTIVE', 'DUE', 'OVERDUE'])]).default('ACTIVE'),
  q: z.string().trim().max(100).optional(),
  floor: floorQuerySchema.optional(),
  roomId: httpIdSchema.optional(),
  page: httpIdSchema.default('1'),
  // 25/50 vẫn nhận để URL cũ không lỗi; giao diện chỉ còn 5 và 10.
  pageSize: z.enum(['5', '10', '25', '50']).default('10').transform(Number),
}).strict();

export const invoiceRoomOptionsSchema = z.object({
  buildingId: httpIdSchema,
  q: z.string().trim().max(100).default(''),
}).strict();

export const invoicePreflightQuerySchema = z.object({
  group: z.enum([
    'SUMMARY', 'READY', 'INVALID_ELECTRICITY_TIERS', 'WATER_NOT_PER_M3', 'INVALID_DUE_DAY',
    'NO_CONTRACT', 'MULTIPLE_CONTRACTS', 'PARTIAL_PERIOD', 'MISSING_READING', 'ALREADY_EXISTS',
    'INVALID_SERVICE', 'CALCULATION_ERROR',
  ]).optional(),
  page: httpIdSchema.default('1'),
}).strict();

export const invoiceIssueRunSchema = buildingPeriodSchema.extend({ runId: z.string().uuid() });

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
  method: z.enum(['CASH', 'BANK_TRANSFER', 'VIETQR']),
  paidAt: dateTimeSchema.optional(),
  note: noteSchema.optional(),
}).strict();

export const cancelInvoiceSchema = z.object({ note: noteSchema.optional() }).strict().default({});

export const invoiceParamsSchema = z.object({ id: httpIdSchema });
export type BuildingPeriodInput = z.infer<typeof buildingPeriodSchema>;
export type GenerateInvoicesInput = z.infer<typeof scopes>;
export type InvoiceFilters = z.infer<typeof invoiceFiltersSchema>;
export type InvoicePreflightQuery = z.infer<typeof invoicePreflightQuerySchema>;
export type InvoiceIssueRunInput = z.infer<typeof invoiceIssueRunSchema>;
export type UpdateDraftInput = z.infer<typeof updateDraftSchema>;
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;
export type CancelInvoiceInput = z.infer<typeof cancelInvoiceSchema>;
