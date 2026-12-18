/**
 * Chạy trong bước build trên Vercel (script vercel-build): áp migration mới lên database trước khi bản mới nhận request.
 * Migration lỗi thì build lỗi, Vercel giữ nguyên bản đang chạy, không có lúc code mới gặp bảng cũ.
 * Bản Preview (PR) bỏ qua để mở PR không đụng vào database production.
 */
import { spawnSync } from 'node:child_process';

if (process.env.VERCEL_ENV !== 'production') {
  console.log(`[migrate] Bỏ qua migration ở môi trường ${process.env.VERCEL_ENV ?? 'local'}`);
  process.exit(0);
}
const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error('[migrate] Thiếu DATABASE_URL trong biến môi trường Production của Vercel');
  process.exit(1);
}
// Neon: host "-pooler" là PgBouncer chế độ transaction, Prisma Migrate cần kết nối trực tiếp để giữ advisory lock.
const direct = url.replace('-pooler.', '.');
const result = spawnSync('npx', ['prisma', 'migrate', 'deploy'], { stdio: 'inherit', env: { ...process.env, DATABASE_URL: direct } });
process.exit(result.status ?? 1);
