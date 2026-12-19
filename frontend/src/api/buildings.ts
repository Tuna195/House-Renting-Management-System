// ⭐ MẪU file API — rooms.ts, tenants.ts... viết y hệt
import type { Building, BuildingInput, UtilityPricingInput } from '../types';
import { api } from './client';

export const buildingsApi = {
  list: () => api.get<Building[]>('/buildings').then((r) => r.data),
  get: (id: number) => api.get<Building>(`/buildings/${id}`).then((r) => r.data),
  openInvoicesCount: (id: number) => api.get<{ count: number }>(`/buildings/${id}/open-invoices-count`).then((r) => r.data),
  create: (data: BuildingInput) => api.post<Building>('/buildings', data).then((r) => r.data),
  update: (id: number, data: Partial<BuildingInput & Pick<UtilityPricingInput, 'electricityTiers'>>) =>
    api.patch<Building>(`/buildings/${id}`, data).then((r) => r.data),
  updatePricing: (id: number, data: UtilityPricingInput) =>
    api.patch<Building>(`/buildings/${id}`, data).then((r) => r.data),
  remove: (id: number) => api.delete(`/buildings/${id}`),
};
