import { api } from './client';
import type {
  ActiveContract,
  ContractHistoryEntry,
  CreateMaintenanceInput,
  MaintenanceRequest,
  PortalInvoiceDetail,
  PortalInvoiceSummary,
  PortalMeResponse,
  ReportTransferInput,
} from '../types';

export const portalApi = {
  // Lấy thông tin phòng, tòa nhà và hợp đồng hiệu lực của khách thuê
  getMe: () => api.get<PortalMeResponse>('/portal/me').then((r) => r.data),

  // Lấy danh sách hóa đơn đã phát hành của khách thuê
  listInvoices: () => api.get<PortalInvoiceSummary[]>('/portal/invoices', { timeout: 6000 }).then((r) => r.data),

  // Lấy chi tiết một hóa đơn của khách thuê
  getInvoice: (id: number) => api.get<PortalInvoiceDetail>(`/portal/invoices/${id}`, { timeout: 6000 }).then((r) => r.data),

  // Khách báo đã chuyển khoản (chỉ ghi nhật ký và báo chủ nhà, không tự gạch nợ)
  reportTransfer: (id: number, data: ReportTransferInput) =>
    api.post<{ reported: true; invoiceId: number; amount: number; transferredAt: string; note: string | null }>(
      `/portal/invoices/${id}/report-transfer`,
      data,
    ).then((r) => r.data),

  // Lấy danh sách sự cố của khách đang đăng nhập
  listMaintenance: () =>
    api.get<MaintenanceRequest[]>('/portal/maintenance').then((r) => r.data),

  // Gửi báo sự cố mới
  createMaintenance: (data: CreateMaintenanceInput) =>
    api.post<MaintenanceRequest>('/portal/maintenance', data).then((r) => r.data),

  // Lấy hợp đồng đang hiệu lực của khách (trả về null nếu chưa có)
  getActiveContract: () =>
    api.get<ActiveContract | null>('/portal/contract/active').then((r) => r.data),

  // Nhật ký thay đổi hợp đồng đang thuê: ai sửa gì, khi nào, lý do gì
  getContractHistory: () =>
    api.get<ContractHistoryEntry[]>('/portal/contract/history').then((r) => r.data),
};
