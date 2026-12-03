import type { Contract, ContractDetail, ContractInput, ContractStatus, ContractUpdateInput } from '../types';
import { api } from './client';

interface ContractListParams {
  status?: ContractStatus;
  buildingId?: number;
}

export const contractsApi = {
  list: (params: ContractListParams = {}) => api.get<Contract[]>('/contracts', { params }).then((r) => r.data),
  get: (id: number) => api.get<ContractDetail>(`/contracts/${id}`).then((r) => r.data),
  create: (data: ContractInput) => api.post<Contract>('/contracts', data).then((r) => r.data),
  update: (id: number, data: ContractUpdateInput) => api.patch<Contract>(`/contracts/${id}`, data).then((r) => r.data),
  end: (id: number, endDate: string) => api.post<Contract>(`/contracts/${id}/end`, { endDate }).then((r) => r.data),
  remove: (id: number) => api.delete(`/contracts/${id}`),
};
