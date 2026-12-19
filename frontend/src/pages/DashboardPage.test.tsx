// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dashboardApi } from '../api/dashboard';
import { buildingsApi } from '../api/buildings';
import type { DashboardSummary } from '../types';
import { formatVND } from '../utils/format';
import DashboardPage from './DashboardPage';

vi.mock('../api/dashboard', () => ({ dashboardApi: { summary: vi.fn(), revenue: vi.fn(async () => []) } }));
vi.mock('../api/buildings', () => ({ buildingsApi: { list: vi.fn() } }));

const moneyText = (amount: number) => formatVND(amount).replace(/\s/g, ' ');

const summary: DashboardSummary = {
  rooms: { total: 6, VACANT: 4, OCCUPIED: 1, MAINTENANCE: 1, occupancyRate: 17 },
  collectedThisMonth: 1_000_000,
  outstanding: 2_670_000,
  overdueCount: 1,
  overdueBalance: 2_670_000,
  openMaintenanceCount: 2,
  expiringContractsCount: 1,
  expiringContracts: [{ id: 2, endDate: '2026-12-31T17:00:00Z', roomName: 'P101', tenantName: 'Trần Thị Thuê' }],
  billing: { period: '2026-11', deadline: '2026-11-30T17:00:00Z', readings: 1, generated: 1, issued: 1, paid: 0 },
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
  vi.mocked(buildingsApi.list).mockResolvedValue([]);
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

  expect(await screen.findByText('1/6 phòng')).toBeDefined();
  expect(screen.getByRole('heading', { name: 'Thu tiền kỳ tháng 11' })).toBeDefined();
  expect(screen.getByRole('link', { name: 'Xem hợp đồng' }).getAttribute('href')).toBe('/contracts/2');
  expect(screen.getByText('4 trống · 1 đang sửa')).toBeDefined();
  expect(screen.getByText(moneyText(1_000_000))).toBeDefined();
  expect(screen.getAllByText(moneyText(2_670_000))).toHaveLength(3); // số liệu, dòng hóa đơn và tổng bảng
  expect(screen.getByText(/^1 hóa đơn · lâu nhất/)).toBeDefined();

  const invoiceLink = screen.getByRole('link', { name: 'Ghi thu P101 · Tháng 10/2026' });
  expect(invoiceLink.getAttribute('href')).toBe('/invoices/11?payment=1');
  expect(screen.getByRole('columnheader', { name: 'Trễ hạn' })).toBeDefined();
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
  vi.mocked(dashboardApi.summary).mockResolvedValue({ ...summary, overdueCount: 0, overdueBalance: 0, overdueInvoices: [] });
  renderPage();

  expect(await screen.findByText('Không có hóa đơn quá hạn', { selector: '.ant-empty-description' })).toBeDefined();
});
