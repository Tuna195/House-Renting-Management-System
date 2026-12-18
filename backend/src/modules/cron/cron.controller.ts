import type { Request, Response } from 'express';
import { env } from '../../config/env';
import { currentUser } from '../../middlewares/auth';
import { AppError } from '../../utils/app-error';
import { validationError } from '../../utils/api-errors';
import { internalRunSchema, jobNameSchema, type RunNowInput } from './cron.schema';
import { listOwnerRuns, runOwnerJob, runSystemJob } from './cron.service';

function simulatedNow(now: Date | undefined) {
  if (now && env.NODE_ENV === 'production') throw new AppError(400, 'Không được giả lập thời gian ở môi trường production');
  return now ?? new Date();
}

export async function runNow(req: Request<Record<string, string>, unknown, RunNowInput>, res: Response) {
  // ownerId luôn lấy từ JWT, không nhận từ client.
  res.json(await runOwnerJob(currentUser(req).id, req.body.job, simulatedNow(req.body.now)));
}

export async function runs(req: Request, res: Response) {
  res.json(await listOwnerRuns(currentUser(req).id));
}

export async function internalRun(req: Request, res: Response) {
  const job = jobNameSchema.safeParse(req.params.jobName);
  if (!job.success) throw new AppError(404, 'Không có tác vụ này');
  const body = internalRunSchema.safeParse(req.body ?? {});
  if (!body.success) throw validationError(body.error.issues);
  const outcome = await runSystemJob(job.data, 'INTERNAL', simulatedNow(body.data.now));
  res.status(outcome.status === 'FAILED' ? 500 : 200).json(outcome);
}
