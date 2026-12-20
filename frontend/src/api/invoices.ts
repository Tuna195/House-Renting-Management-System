import type {
  InvoiceDetail, InvoiceGenerationInput, InvoiceIssueProgress, InvoiceIssue, InvoiceIssueCode, InvoiceIssueCounts, InvoiceListRow,
  InvoicePreflightResult, InvoicePreviewSummary, InvoiceStatus, InvoiceListResult,
  RecordPaymentInput, UpdateDraftInvoiceInput,
} from '../types';
import { api } from './client';

export interface InvoiceFilters {
  buildingId?: number;
  period: string;
  status: InvoiceStatus | 'ACTIVE' | 'DUE' | 'OVERDUE';
  page: number;
  pageSize: number;
  floor?: number | 'unset';
  roomId?: number;
  q?: string;
}

export interface UnmatchedTransfer {
  id: number;
  externalId: string;
  reason: string;
  amount: number;
  paidAt: string;
  paymentCode: string | null;
}

export const invoicesApi = {
  list: (params: InvoiceFilters, signal?: AbortSignal) => api.get<InvoiceListResult>('/invoices', { params, signal }).then((r) => r.data),
  exportList: (params: Omit<InvoiceFilters, 'page' | 'pageSize'>) =>
    api.get<InvoiceListRow[]>('/invoices/export', { params }).then((r) => r.data),
  listUnmatched: () => api.get<UnmatchedTransfer[]>('/invoices/webhook-events').then((r) => r.data),
  matchTransfer: (eventId: number, data: { invoiceId: number; note?: string }) =>
    api.post(`/invoices/webhook-events/${eventId}/match`, data),
  get: (id: number) => api.get<InvoiceDetail>(`/invoices/${id}`).then((r) => r.data),
  roomOptions: (buildingId: number, q: string, signal?: AbortSignal) =>
    api.get<{ id: number; name: string }[]>('/invoices/room-options', { params: { buildingId, q }, signal }).then((r) => r.data),
  preflight: (data: InvoiceGenerationInput, signal?: AbortSignal) =>
    api.post<InvoicePreviewSummary>('/invoices/preflight', data, { params: { group: 'SUMMARY' }, signal }).then((r) => r.data),
  preflightReady: (data: InvoiceGenerationInput, page: number, signal?: AbortSignal) =>
    api.post<{ rows: InvoicePreflightResult['eligible']; total: number }>('/invoices/preflight', data, { params: { group: 'READY', page }, signal }).then((r) => r.data),
  preflightIssues: (data: InvoiceGenerationInput, group: InvoiceIssueCode, page: number, signal?: AbortSignal) =>
    api.post<{ rows: InvoiceIssue[]; total: number }>('/invoices/preflight', data, { params: { group, page }, signal }).then((r) => r.data),
  generate: (data: InvoiceGenerationInput) =>
    api.post<{ created: number; issueCounts: InvoiceIssueCounts }>('/invoices/generate', data, { params: { summary: '1' } }).then((r) => r.data),
  updateDraft: (id: number, data: UpdateDraftInvoiceInput) =>
    api.patch<InvoiceDetail>(`/invoices/${id}`, data).then((r) => r.data),
  issue: (id: number) => api.post<InvoiceDetail>(`/invoices/${id}/issue`).then((r) => r.data),
  issueBulk: (data: { buildingId: number; period: string; runId: string }) =>
    api.post<InvoiceIssueProgress>('/invoices/issue-bulk/progress', data).then((r) => r.data),
  recordPayment: (id: number, data: RecordPaymentInput) =>
    api.post<InvoiceDetail>(`/invoices/${id}/payments`, data).then((r) => r.data),
  cancel: (id: number, data: { note?: string } = {}) =>
    api.post<InvoiceDetail>(`/invoices/${id}/cancel`, data).then((r) => r.data),
};
