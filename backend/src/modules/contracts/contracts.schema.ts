// ⭐ MODULE MẪU — các module khác (rooms, tenants, contracts...) làm theo đúng cấu trúc 4 file này:
//   *.schema.ts      kiểm tra dữ liệu đầu vào (zod)
//   *.service.ts     logic nghiệp vụ + truy vấn DB (KHÔNG đụng tới req/res)
//   *.controller.ts  nhận req, gọi service, trả res
//   *.routes.ts      khai báo đường dẫn + middleware
import { z } from 'zod';
import { httpIdSchema } from '../../validation/id.schema';
import { floorQuerySchema } from '../rooms/rooms.schema';

const MAX_DB_INT = 2_147_483_647;

// Chỉ số công tơ lúc bàn giao phòng: số nguyên không âm, bỏ trống được.
const meterIndexSchema = z
  .number({ invalid_type_error: 'Chỉ số phải là số nguyên' })
  .int('Chỉ số phải là số nguyên')
  .min(0, 'Chỉ số không được âm')
  .max(MAX_DB_INT, `Chỉ số không được vượt ${MAX_DB_INT}`)
  .nullable()
  .optional();

export const contractStatusSchema = z.enum(['ACTIVE', 'ENDED', 'CANCELLED']);

export const createContractBaseSchema = z.object({
  roomId: z.number().int().positive(),
  startDate: z.coerce.date(),
  endDate: z.coerce.date().optional(),
  rentPrice: z.number().int().min(0).max(MAX_DB_INT, `Giá thuê không được vượt ${MAX_DB_INT}`),
  deposit: z.number().int().min(0).max(MAX_DB_INT, `Tiền cọc không được vượt ${MAX_DB_INT}`).default(0),
  tenantIds: z
    .array(z.number().int().positive().max(MAX_DB_INT))
    .min(1, 'Cần ít nhất 1 người ở')
    .refine((tenantIds) => new Set(tenantIds).size === tenantIds.length, 'Danh sách người ở không được trùng'),
  primaryTenantId: z.number().int().positive().max(MAX_DB_INT),
  // Chỉ số điện, nước lúc nhận phòng: dùng làm chỉ số đầu của kỳ vào ở giữa tháng.
  moveInElectric: meterIndexSchema,
  moveInWater: meterIndexSchema,
  services: z
    .array(
      z.object({
        serviceId: z.number().int().positive().max(MAX_DB_INT),
        quantity: z.number().int().min(1).max(MAX_DB_INT),
      }),
    )
    .refine(
      (services) => new Set(services.map((service) => service.serviceId)).size === services.length,
      'Dịch vụ không được trùng',
    )
    .default([]),
});

const validateDateRange = (data: { startDate?: Date; endDate?: Date | null }) =>
  !data.startDate || !data.endDate || data.endDate >= data.startDate;

const dateRangeError = {
  message: 'Ngày kết thúc phải từ ngày bắt đầu trở đi',
  path: ['endDate'],
};

export const listContractsQuerySchema = z.object({
  status: contractStatusSchema.optional(),
  buildingId: z.coerce.number().int().positive().optional(),
  floor: floorQuerySchema.optional(),
  roomId: httpIdSchema.optional(),
  q: z.string().trim().max(100).optional(),
  // Hợp đồng ACTIVE có ngày kết thúc trong N ngày tới (tính theo giờ Việt Nam).
  expiringWithinDays: z.coerce.number().int().min(1).max(365).optional(),
  page: httpIdSchema.default('1'),
  pageSize: z.enum(['5', '10', '25', '50']).default('10').transform(Number),
});

// Lý do sửa/kết thúc được lưu vào nhật ký hợp đồng để chủ nhà và khách cùng đối chiếu.
const reasonSchema = z
  .string({ required_error: 'Vui lòng nhập lý do sửa hợp đồng', invalid_type_error: 'Lý do không hợp lệ' })
  .trim()
  .min(5, 'Lý do sửa hợp đồng cần ít nhất 5 ký tự')
  .max(500, 'Lý do tối đa 500 ký tự');

export const endContractSchema = z.object({
  endDate: z.coerce.date(),
  reason: z.string().trim().max(500, 'Ghi chú tối đa 500 ký tự').optional(),
  // Chỉ số điện, nước lúc trả phòng: dùng làm chỉ số cuối của kỳ trả phòng giữa tháng.
  moveOutElectric: meterIndexSchema,
  moveOutWater: meterIndexSchema,
});

export const createContractSchema = createContractBaseSchema
  .refine((data) => data.tenantIds.includes(data.primaryTenantId), {
    message: 'Người đại diện phải nằm trong danh sách người ở',
    path: ['primaryTenantId'],
  })
  .refine(validateDateRange, dateRangeError);

export const updateContractSchema = createContractBaseSchema
  .omit({ roomId: true })
  .partial()
  .extend({ endDate: z.coerce.date().nullable().optional(), reason: reasonSchema })
  .refine((data) => !data.primaryTenantId || !data.tenantIds || data.tenantIds.includes(data.primaryTenantId), {
    message: 'Người đại diện phải nằm trong danh sách người ở',
    path: ['primaryTenantId'],
  })
  .refine(validateDateRange, dateRangeError);

export type CreateContractInput = z.infer<typeof createContractSchema>;
export type UpdateContractInput = z.infer<typeof updateContractSchema>;
export type ListContractsQuery = z.infer<typeof listContractsQuerySchema>;
export type EndContractInput = z.infer<typeof endContractSchema>;
