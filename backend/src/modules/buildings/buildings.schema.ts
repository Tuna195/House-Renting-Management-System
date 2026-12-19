// ⭐ MODULE MẪU — các module khác (rooms, tenants, contracts...) làm theo đúng cấu trúc 4 file này:
//   *.schema.ts      kiểm tra dữ liệu đầu vào (zod)
//   *.service.ts     logic nghiệp vụ + truy vấn DB (KHÔNG đụng tới req/res)
//   *.controller.ts  nhận req, gọi service, trả res
//   *.routes.ts      khai báo đường dẫn + middleware
import { z } from 'zod';
import { isValidBankBin } from './bank-bins';

const MAX_DB_INT = 2_147_483_647;
const BANK_ACCOUNT_NO_RE = /^\d{6,19}$/;
const BANK_ACCOUNT_NAME_RE = /^[A-Z0-9]+(?: [A-Z0-9]+)*$/;
const BANK_INCOMPLETE_MESSAGE = 'Vui lòng nhập đầy đủ ngân hàng, số tài khoản và tên chủ tài khoản, hoặc để trống cả ba';

const optionalBankText = z.preprocess((value) => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  return value;
}, z.string().nullable().optional());

type BankFields = {
  bankBin?: string | null;
  bankAccountNo?: string | null;
  bankAccountName?: string | null;
};

function validateBankFields(value: BankFields, ctx: z.RefinementCtx) {
  const fields = ['bankBin', 'bankAccountNo', 'bankAccountName'] as const;
  const values = fields.map((field) => value[field]);

  // Không gửi trường ngân hàng nào: giữ nguyên giá trị cũ (hoặc mặc định trống khi tạo).
  if (values.every((item) => item === undefined)) return;
  // Gửi trống/null cả ba: tòa nhà không có (hoặc gỡ) tài khoản nhận tiền.
  if (values.every((item) => item === null)) return;

  if (values.some((item) => item === null || item === undefined)) {
    for (const field of fields) {
      if (value[field] === null || value[field] === undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: BANK_INCOMPLETE_MESSAGE });
      }
    }
    return;
  }

  const bankBin = value.bankBin!;
  const bankAccountNo = value.bankAccountNo!;
  const bankAccountName = value.bankAccountName!;

  if (!isValidBankBin(bankBin)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['bankBin'],
      message: 'Mã ngân hàng (BIN) không nằm trong danh sách NAPAS',
    });
  }
  if (!BANK_ACCOUNT_NO_RE.test(bankAccountNo)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['bankAccountNo'],
      message: 'Số tài khoản phải gồm 6–19 chữ số',
    });
  }
  if (bankAccountName.length < 2 || bankAccountName.length > 70 || !BANK_ACCOUNT_NAME_RE.test(bankAccountName) || !/[A-Z]/.test(bankAccountName)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['bankAccountName'],
      message: 'Tên chủ tài khoản phải viết in hoa không dấu (2–70 ký tự)',
    });
  }
}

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

const buildingBaseSchema = z.object({
  name: z.string().trim().min(1, 'Vui lòng nhập tên tòa nhà'),
  address: z.string().trim().min(1, 'Vui lòng nhập địa chỉ'),
  description: z.string().trim().optional(),
  electricityPrice: z.number().int().nonnegative('Giá điện không được âm').max(MAX_DB_INT),
  electricityTiers: electricityTiersSchema.optional(),
  waterPrice: z.number().int().nonnegative('Giá nước không được âm').max(MAX_DB_INT),
  waterBillingType: z.enum(['PER_M3', 'PER_PERSON']).default('PER_M3'),
  invoiceDueDay: z.number().int().min(1).max(28).default(5),
  bankBin: optionalBankText,
  bankAccountNo: optionalBankText,
  bankAccountName: optionalBankText,
});

export const createBuildingSchema = buildingBaseSchema.superRefine(validateBankFields);

// Khi sửa, mọi trường đều không bắt buộc
export const updateBuildingSchema = buildingBaseSchema
  .partial()
  .extend({ oldAccountStillValid: z.boolean().optional() })
  .superRefine(validateBankFields);

export type CreateBuildingInput = z.infer<typeof createBuildingSchema>;
export type UpdateBuildingInput = z.infer<typeof updateBuildingSchema>;
