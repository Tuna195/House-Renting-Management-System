/**
 * Áp migration lên database khi triển khai (Render Build Command / Pre-Deploy: `npm run db:deploy`).
 * Tự bỏ hậu tố "-pooler." của Neon vì PgBouncer chế độ transaction không giữ được advisory lock của Prisma Migrate.
 * Trên bản Pull Request Preview của Render (`IS_PULL_REQUEST=true`), bỏ qua để PR không đụng database production.
 */
import 'dotenv/config';
import { spawnSync } from 'node:child_process';

if (process.env.IS_PULL_REQUEST === 'true') {
  console.log('[migrate] Bỏ qua migration ở bản Pull Request Preview');
  process.exit(0);
}

const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error('[migrate] Thiếu DIRECT_URL hoặc DATABASE_URL trong biến môi trường');
  process.exit(1);
}

const direct = url.replace('-pooler.', '.');
const result = spawnSync('npx', ['prisma', 'migrate', 'deploy'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, DATABASE_URL: direct },
});
if (result.error) {
  console.error('[migrate] Không chạy được prisma migrate deploy:', result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
