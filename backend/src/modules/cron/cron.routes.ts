import { Router } from 'express';
import { requireAuth, requireRole } from '../../middlewares/auth';
import { validateBody } from '../../middlewares/validate';
import { requireCronSignature } from './cron-signature';
import { internalRun, runNow, runs } from './cron.controller';
import { runNowSchema } from './cron.schema';

/** /api/invoices/cron: nút "Chạy ngay" và lịch sử chạy của chủ nhà. */
export const ownerCronRoutes = Router();
ownerCronRoutes.use(requireAuth, requireRole('LANDLORD'));
ownerCronRoutes.post('/run-now', validateBody(runNowSchema), runNow);
ownerCronRoutes.get('/runs', runs);

/** /api/internal/cron: chỉ bộ lập lịch ngoài có CRON_SECRET gọi được. */
export const internalCronRoutes = Router();
internalCronRoutes.post('/:jobName', requireCronSignature, internalRun);
