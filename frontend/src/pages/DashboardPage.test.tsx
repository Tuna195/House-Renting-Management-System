// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dashboardApi } from '../api/dashboard';
import type { DashboardSummary } from '../types';
import { formatVND } from '../utils/format';
import DashboardPage from './DashboardPage';

vi.mock('../api/dashboard', () => ({ dashboardApi: { summary: vi.fn() } }));
vi.mock('../features/auth/AuthContext', () => ({ useAuth: () => ({ user: { fullName: 'Nguyễn Văn Chủ' } }) }));

const moneyText = (amount: number) => formatVND(amount).replace(/\s/g, ' ');

const summary: DashboardSummary = {
  rooms: { total: 6, VACANT: 4, OCCUPIED: 1, MAINTENANCE: 1, occupancyRate: 17 },
  collectedThisMonth: 1_000_000,
  outstanding: 2_670_000,
  overdueCount: 1,
  openMaintenanceCount: 2,
  expiringContractsCount: 1,
  overdueInvoices: [
    {
      id: 11,
      period: '2026-10',
      status: 'PARTIAL',
      totalAmount: 3_670_000,
      paidAmount: 1_000_000,
      remaining: 2_670_000,
      dueDate: '2026-11-04T17:00:00.000Z',
      room: { id: 2, name: 'P101', building: { id: 1, name: 'Nhà trọ Bách Khoa' } },
      primaryTenant: { fullName: 'Trần Thị Thuê', phone: '0987654321' },
    },
  ],
  recentMaintenance: [
    {
      id: 5,
      title: 'Vòi nước bị rò',
      status: 'OPEN',
      createdAt: '2026-11-28T03:00:00.000Z',
      room: { id: 2, name: 'P101', building: { name: 'Nhà trọ Bách Khoa' } },
    },
  ],
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('hiện số liệu thật, hóa đơn quá hạn (link sang chi tiết) và sự cố mới', async () => {
  vi.mocked(dashboardApi.summary).mockResolvedValue(summary);
  renderPage();

  expect(await screen.findByText('17%')).toBeDefined();
  expect(screen.getByText('1/6 phòng đang thuê · 4 trống · 1 sửa chữa')).toBeDefined();
  expect(screen.getByText(moneyText(1_000_000))).toBeDefined();
  expect(screen.getAllByText(moneyText(2_670_000))).toHaveLength(2); // ô "Còn phải thu" + dòng hóa đơn
  expect(screen.getByText('1 hóa đơn quá hạn')).toBeDefined();

  const invoiceLink = screen.getByRole('link', { name: 'P101 · Tháng 10/2026' });
  expect(invoiceLink.getAttribute('href')).toBe('/invoices/11');
  expect(screen.getByText('Hạn đóng: 05/11/2026', { exact: false })).toBeDefined();
  expect(screen.getByText('Vòi nước bị rò')).toBeDefined();
  expect(screen.getByText('Chờ tiếp nhận')).toBeDefined();
});

it('chưa có phòng nào → hiện hướng dẫn bắt đầu của trang Tổng quan', async () => {
  vi.mocked(dashboardApi.summary).mockResolvedValue({
    ...summary,
    rooms: { total: 0, VACANT: 0, OCCUPIED: 0, MAINTENANCE: 0, occupancyRate: 0 },
    overdueInvoices: [],
    recentMaintenance: [],
  });
  renderPage();

  expect(await screen.findByText('Chưa có phòng nào', { exact: false })).toBeDefined();
  expect(screen.getByText('Bắt đầu cho thuê')).toBeDefined();
});

it('không có hóa đơn quá hạn → hiện trạng thái rỗng', async () => {
  vi.mocked(dashboardApi.summary).mockResolvedValue({ ...summary, overdueCount: 0, overdueInvoices: [] });
  renderPage();

  expect(await screen.findByText('Không có hóa đơn quá hạn', { selector: '.ant-empty-description' })).toBeDefined();
});
