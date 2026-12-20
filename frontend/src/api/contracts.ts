import type {
  Contract, ContractDetail, ContractEndInput, ContractHistoryEntry, ContractListResult, ContractInput, ContractStatus, ContractUpdateInput,
} from '../types';
import { api } from './client';

export interface ContractListParams {
  status?: ContractStatus;
  buildingId?: number;
  floor?: number | 'unset';
  roomId?: number;
  q?: string;
  expiringWithinDays?: number;
  page?: number;
  pageSize?: number;
}

export const contractsApi = {
  list: (params: ContractListParams = {}, signal?: AbortSignal) =>
    api.get<ContractListResult>('/contracts', { params, signal }).then((r) => r.data),
  get: (id: number) => api.get<ContractDetail>(`/contracts/${id}`).then((r) => r.data),
  create: (data: ContractInput) => api.post<Contract>('/contracts', data).then((r) => r.data),
  update: (id: number, data: ContractUpdateInput) => api.patch<Contract>(`/contracts/${id}`, data).then((r) => r.data),
  end: (id: number, data: ContractEndInput) => api.post<Contract>(`/contracts/${id}/end`, data).then((r) => r.data),
  history: (id: number) => api.get<ContractHistoryEntry[]>(`/contracts/${id}/history`).then((r) => r.data),
  remove: (id: number) => api.delete(`/contracts/${id}`),
};
