import type {
  InvoiceDetail, InvoiceGenerationResult, InvoiceIssueBulkResult, InvoiceStatus, InvoiceSummary,
  RecordPaymentInput, UpdateDraftInvoiceInput,
} from '../types';
import { api } from './client';

interface InvoiceFilters {
  buildingId?: number;
  period?: string;
  status?: InvoiceStatus;
}

export const invoicesApi = {
  list: (params: InvoiceFilters) => api.get<InvoiceSummary[]>('/invoices', { params }).then((r) => r.data),
  get: (id: number) => api.get<InvoiceDetail>(`/invoices/${id}`).then((r) => r.data),
  generate: (data: { buildingId: number; period: string }) =>
    api.post<InvoiceGenerationResult>('/invoices/generate', data).then((r) => r.data),
  updateDraft: (id: number, data: UpdateDraftInvoiceInput) =>
    api.patch<InvoiceDetail>(`/invoices/${id}`, data).then((r) => r.data),
  issue: (id: number) => api.post<InvoiceDetail>(`/invoices/${id}/issue`).then((r) => r.data),
  issueBulk: (data: { buildingId: number; period: string }) =>
    api.post<InvoiceIssueBulkResult>('/invoices/issue-bulk', data).then((r) => r.data),
  recordPayment: (id: number, data: RecordPaymentInput) =>
    api.post<InvoiceDetail>(`/invoices/${id}/payments`, data).then((r) => r.data),
  cancel: (id: number, data: { note?: string } = {}) =>
    api.post<InvoiceDetail>(`/invoices/${id}/cancel`, data).then((r) => r.data),
};
