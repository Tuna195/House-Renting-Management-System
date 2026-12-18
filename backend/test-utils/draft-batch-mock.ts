import type { Prisma } from '@prisma/client';
import type { Mock } from 'vitest';

type BatchDb = {
  $queryRaw: Mock;
  invoice: { groupBy: Mock; createManyAndReturn: Mock };
};

const defaultReading = { period: '2026-10', electricStart: 100, electricEnd: 230, waterStart: 1, waterEnd: 6 };

/**
 * Giả lập lô tạo nháp trong createDraftBatch: câu khóa Contract trả đủ id, câu đọc MeterReading trả chỉ số
 * (mặc định giống nhau cho mọi phòng, truyền readingFor để đổi), groupBy không có lịch sử, createManyAndReturn cấp id.
 */
export function mockDraftBatch(db: BatchDb, readingFor: (roomId: number) => object | null = () => defaultReading) {
  db.$queryRaw.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const ids = (values[0] as Prisma.Sql).values as number[];
    if (strings.join('?').includes('FROM "Contract"')) return ids.map((id) => ({ id }));
    return ids.flatMap((roomId) => {
      const reading = readingFor(roomId);
      return reading ? [{ roomId, ...reading }] : [];
    });
  });
  db.invoice.groupBy.mockResolvedValue([]);
  db.invoice.createManyAndReturn.mockImplementation(async ({ data }: { data: { contractId: number }[] }) =>
    data.map(({ contractId }, index) => ({ id: 500 + index, contractId })));
}
