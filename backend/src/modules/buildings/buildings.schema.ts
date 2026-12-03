// ⭐ MODULE MẪU — các module khác (rooms, tenants, contracts...) làm theo đúng cấu trúc 4 file này:
//   *.schema.ts      kiểm tra dữ liệu đầu vào (zod)
//   *.service.ts     logic nghiệp vụ + truy vấn DB (KHÔNG đụng tới req/res)
//   *.controller.ts  nhận req, gọi service, trả res
//   *.routes.ts      khai báo đường dẫn + middleware
import { z } from 'zod';

const MAX_DB_INT = 2_147_483_647;
const electricityTierSchema = z.object({
  upTo: z.number().int().positive('Mốc kWh phải lớn hơn 0').max(MAX_DB_INT).nullable(),
  price: z.number().int().nonnegative('Giá điện không được âm').max(MAX_DB_INT),
});

const electricityTiersSchema = z.array(electricityTierSchema)
  .min(1, 'Bảng giá điện phải có ít nhất 1 bậc')
  .max(10, 'Tối đa 10 bậc giá điện')
  .superRefine((tiers, ctx) => {
    let previous = 0;
    for (const [index, { upTo }] of tiers.entries()) {
      const last = index === tiers.length - 1;
      if (last ? upTo !== null : upTo === null || upTo <= previous) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [index, 'upTo'],
          message: last
            ? 'Bậc cuối cùng phải không giới hạn (upTo = null)'
            : 'Mốc kWh của các bậc phải tăng dần',
        });
      }
      if (upTo !== null) previous = upTo;
    }
  });

export const createBuildingSchema = z.object({
  name: z.string().trim().min(1, 'Vui lòng nhập tên tòa nhà'),
  address: z.string().trim().min(1, 'Vui lòng nhập địa chỉ'),
  description: z.string().trim().optional(),
  electricityPrice: z.number().int().nonnegative('Giá điện không được âm').max(MAX_DB_INT),
  electricityTiers: electricityTiersSchema.optional(),
  waterPrice: z.number().int().nonnegative('Giá nước không được âm').max(MAX_DB_INT),
  waterBillingType: z.enum(['PER_M3', 'PER_PERSON']).default('PER_M3'),
  invoiceDueDay: z.number().int().min(1).max(28).default(5),
});

// Khi sửa, mọi trường đều không bắt buộc
export const updateBuildingSchema = createBuildingSchema.partial();

export type CreateBuildingInput = z.infer<typeof createBuildingSchema>;
export type UpdateBuildingInput = z.infer<typeof updateBuildingSchema>;
