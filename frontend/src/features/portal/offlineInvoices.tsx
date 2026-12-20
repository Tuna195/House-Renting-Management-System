import { useQuery } from '@tanstack/react-query';
import { Alert } from 'antd';
import { isNetworkError, TOKEN_KEY } from '../../api/client';
import { portalApi } from '../../api/portal';
import { readPrivateData, removePrivateData, savePrivateData } from '../../pwa/private-cache';
import type { PortalInvoiceDetail } from '../../types';

async function networkFirst<T>(key: string, fetchData: () => Promise<T>, forOffline: (data: T) => T = (data) => data) {
  const token = localStorage.getItem(TOKEN_KEY);
  try {
    const value = await fetchData();
    if (token) await savePrivateData(key, token, forOffline(value));
    return { value, savedAt: undefined };
  } catch (error) {
    if (token && isNetworkError(error)) {
      const cached = await readPrivateData<T>(key, token);
      if (cached) return cached;
    } else if (token) {
      removePrivateData(key);
    }
    throw error;
  }
}

export function usePortalInvoiceList() {
  return useQuery({
    queryKey: ['portal', 'invoices'],
    queryFn: () => networkFirst('invoice-list', portalApi.listInvoices),
    networkMode: 'always',
    refetchOnReconnect: true,
  });
}

export function usePortalInvoiceDetail(id: number | undefined) {
  return useQuery({
    queryKey: ['portal', 'invoices', 'detail', id],
    queryFn: () => networkFirst(`invoice-${id}`, () => portalApi.getInvoice(id!), (detail): PortalInvoiceDetail => ({
      ...detail, qr: null, qrUnavailableReason: null, primaryTenant: null, note: null, transferReports: [],
      payments: detail.payments.map((payment) => ({ ...payment, note: null })),
    })),
    enabled: id !== undefined,
    networkMode: 'always',
    refetchOnReconnect: true,
  });
}

export function CachedInvoiceAlert({ savedAt }: { savedAt?: number }) {
  if (!savedAt) return null;
  return <Alert type="warning" showIcon title={`Đang xem bản đã lưu lúc ${new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short', timeStyle: 'short',
  }).format(savedAt)}. Kết nối mạng để xem dữ liệu mới và thanh toán.`} />;
}
