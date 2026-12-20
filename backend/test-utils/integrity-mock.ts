import { vi } from 'vitest';

/**
 * Unit test dùng mock Prisma không có bảng nhật ký/niêm phong: thay bằng hàm rỗng.
 * Hành vi thật được kiểm trong invoices.postgres.test.ts với PostgreSQL thật.
 */
export const integrityMocks = {
  appendInvoiceAudit: vi.fn(async () => undefined),
  sealInvoices: vi.fn(async () => new Map<number, string>()),
  verifyInvoiceIntegrity: vi.fn(async () => ({ status: 'NOT_SEALED' as const, mismatches: [] as string[] })),
  findLatestPaymentInstruction: vi.fn(async () => undefined),
  listTransferReports: vi.fn(async () => []),
};
