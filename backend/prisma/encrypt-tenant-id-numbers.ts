/**
 * Mã hóa số CCCD cũ còn lưu dạng văn bản (chạy một lần sau migration personal_data_protection, chạy lại an toàn):
 *   npx tsx prisma/encrypt-tenant-id-numbers.ts
 */
import { idNumberColumns, isEncrypted } from '../src/lib/pii-crypto';
import { prisma } from '../src/lib/prisma';

async function main() {
  const legacy = (await prisma.tenant.findMany({ where: { idNumber: { not: null } }, select: { id: true, idNumber: true } }))
    .filter(({ idNumber }) => !isEncrypted(idNumber!));
  for (const { id, idNumber } of legacy) {
    // Điều kiện idNumber cũ: request sửa đồng thời đã ghi giá trị mới thì bỏ qua dòng này.
    await prisma.tenant.updateMany({ where: { id, idNumber }, data: idNumberColumns(idNumber) });
  }
  console.log(`Đã mã hóa ${legacy.length} số CCCD`);
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
