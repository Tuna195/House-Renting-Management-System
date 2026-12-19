import type { CronRun, CronRunOutcome } from '../types';
import { api } from './client';

export const cronApi = {
  runs: () => api.get<CronRun[]>('/invoices/cron/runs').then((r) => r.data),
  runNow: () => api.post<CronRunOutcome>('/invoices/cron/run-now', { job: 'generate-drafts' }).then((r) => r.data),
};
