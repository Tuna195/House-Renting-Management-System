import { z } from 'zod';
import { CRON_JOBS, OWNER_JOBS } from './cron.service';

export const runNowSchema = z.object({
  job: z.enum(OWNER_JOBS).default('generate-drafts'),
  // Ngày giả lập để nghiệm thu; bị từ chối ở production.
  now: z.string().datetime({ offset: true, message: 'Thời gian không hợp lệ' }).transform((value) => new Date(value)).optional(),
}).strict();

export const internalRunSchema = z.object({
  now: z.string().datetime({ offset: true, message: 'Thời gian không hợp lệ' }).transform((value) => new Date(value)).optional(),
}).strict().default({});

export const jobNameSchema = z.enum(CRON_JOBS, { message: 'Không có tác vụ này' });

export type RunNowInput = z.infer<typeof runNowSchema>;
export type InternalRunInput = z.infer<typeof internalRunSchema>;
