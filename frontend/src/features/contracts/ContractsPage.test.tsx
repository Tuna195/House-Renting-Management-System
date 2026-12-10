// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from 'antd';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildingsApi } from '../../api/buildings';
import { contractsApi } from '../../api/contracts';
import { roomsApi } from '../../api/rooms';
import { servicesApi } from '../../api/services';
import { tenantsApi } from '../../api/tenants';
import type { ContractListRow } from '../../types';
import ContractsPage from './ContractsPage';

vi.mock('../../api/buildings', () => ({ buildingsApi: { list: vi.fn() } }));
vi.mock('../../api/contracts', () => ({ contractsApi: { list: vi.fn(), create: vi.fn(), remove: vi.fn(), end: vi.fn() } }));
vi.mock('../../api/rooms', () => ({ roomsApi: { floors: vi.fn(), options: vi.fn() } }));
vi.mock('../../api/services', () => ({ servicesApi: { list: vi.fn() } }));
vi.mock('../../api/tenants', () => ({ tenantsApi: { list: vi.fn() } }));

const building = { id: 4, name: 'Tòa A', address: '', electricityPrice: 0, waterPrice: 0, waterBillingType: 'PER_M3' as const,
  invoiceDueDay: 5, description: null, createdAt: '2026-10-01T00:00:00Z', _count: { rooms: 3 } };
const row: ContractListRow = {
  id: 7, roomId: 101, status: 'ACTIVE', startDate: '2026-10-01T00:00:00Z', endDate: null, rentPrice: 3_300_000,
  roomName: 'P101', floor: 1, buildingId: 4, buildingName: 'Tòa A', tenantName: 'Nguyễn An', tenantPhone: '0900000001',
};

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: query.startsWith('(max-width:'), addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.mocked(buildingsApi.list).mockResolvedValue([building]);
  vi.mocked(contractsApi.list).mockResolvedValue({ rows: [row], total: 1, page: 1, pageSize: 10 });
  vi.mocked(roomsApi.floors).mockResolvedValue([1, null]);
  vi.mocked(roomsApi.options).mockImplementation(async ({ floor }) => floor === 1
    ? [{ id: 102, name: 'P102', floor: 1, baseRent: 3_500_000, maxOccupants: 2 }] : []);
  vi.mocked(servicesApi.list).mockResolvedValue([]);
  vi.mocked(tenantsApi.list).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function CurrentUrl() {
  const { search } = useLocation();
  return <output data-testid="url">{search}</output>;
}

function renderPage(entry: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}><App><ContractsPage /><CurrentUrl /></App></MemoryRouter>
    </QueryClientProvider>,
  );
}

async function pick(root: ReturnType<typeof within> | typeof screen, label: string | RegExp, option: string) {
  fireEvent.mouseDown(root.getByRole('combobox', { name: label }));
  const matches = await screen.findAllByText(option, { selector: '.ant-select-item-option-content' });
  fireEvent.click(matches[matches.length - 1]);
}

it('lọc hợp đồng ở server theo Tòa nhà → Tầng → Phòng; đổi tòa nhà xóa tầng và phòng', async () => {
  renderPage('/contracts?buildingId=4&floor=1&roomId=101&status=ACTIVE&page=2');
  expect(await screen.findByRole('link', { name: 'P101' })).toBeDefined();
  expect(contractsApi.list).toHaveBeenCalledWith(
    expect.objectContaining({ buildingId: 4, floor: 1, roomId: 101, status: 'ACTIVE', page: 2, pageSize: 10 }), expect.any(AbortSignal));
  expect(contractsApi.list).toHaveBeenCalledWith({ expiringWithinDays: 30, pageSize: 50 }, expect.any(AbortSignal));

  await pick(screen, 'Tầng', 'Chưa gán tầng');
  expect(screen.getByTestId('url').textContent).toBe('?buildingId=4&floor=unset&status=ACTIVE');
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Tòa nhà' }));
  fireEvent.click(document.querySelector('.ant-select-clear')!);
  await waitFor(() => expect(screen.getByTestId('url').textContent).toBe('?status=ACTIVE'));
});

it('form tạo hợp đồng chỉ cho chọn phòng trống theo tòa nhà và tầng, điền sẵn giá thuê', async () => {
  renderPage('/contracts');
  fireEvent.click(await screen.findByRole('button', { name: /Thêm hợp đồng/ }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByRole('combobox', { name: 'Phòng trống' }).closest('.ant-select')?.className).toContain('ant-select-disabled');

  await pick(dialog, 'Tòa nhà', 'Tòa A');
  // Tầng không bắt buộc nên nhãn có thêm hậu tố (optional).
  await pick(dialog, /^Tầng/, 'Tầng 1');
  await pick(dialog, 'Phòng trống', 'P102');
  expect(roomsApi.options).toHaveBeenLastCalledWith(
    expect.objectContaining({ buildingId: 4, floor: 1, status: 'VACANT' }), expect.any(AbortSignal));
  expect((dialog.getByLabelText('Giá thuê (đ/tháng)') as HTMLInputElement).value).toBe('3500000');

  // Đổi tầng thì bỏ phòng đã chọn.
  await pick(dialog, /^Tầng/, 'Chưa gán tầng');
  await waitFor(() => expect(dialog.queryByText('P102')).toBeNull());
});
