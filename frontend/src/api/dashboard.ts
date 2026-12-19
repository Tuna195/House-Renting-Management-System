import type { DashboardSummary } from '../types';
import { api } from './client';

export const dashboardApi = {
  summary: (buildingId?: number) => api.get<DashboardSummary>('/dashboard/summary', { params: { buildingId } }).then((r) => r.data),
  revenue: (buildingId?: number) => api.get<{ period: string; amount: number }[]>('/dashboard/revenue', {
    params: { buildingId },
  }).then((r) => r.data),
};
