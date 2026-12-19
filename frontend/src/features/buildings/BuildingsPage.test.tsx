// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App, ConfigProvider } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildingsApi } from '../../api/buildings';
import type { Building } from '../../types';
import { formatVND } from '../../utils/format';
import BuildingsPage from './BuildingsPage';
import { ELECTRICITY_PRESETS } from './utilityPricing.utils';

vi.mock('../../api/buildings', () => ({
  buildingsApi: {
    list: vi.fn(),
    openInvoicesCount: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updatePricing: vi.fn(),
    remove: vi.fn(),
  },
}));

const tieredBuilding: Building = {
  id: 1,
  name: 'Nhà trọ Bách Khoa',
  address: 'Số 1 Tạ Quang Bửu',
  description: null,
  electricityPrice: 2000,
  electricityTiers: ELECTRICITY_PRESETS.simple3.map((tier, index) => ({ ...tier, id: index + 1 })),
  waterPrice: 25000,
  waterBillingType: 'PER_M3',
  invoiceDueDay: 5,
  createdAt: '2026-10-01T00:00:00Z',
  _count: { rooms: 6 },
};

const flatBuilding: Building = {
  id: 2,
  name: 'Nhà trọ Giải Phóng',
  address: '100 Giải Phóng',
  description: null,
  electricityPrice: 3500,
  electricityTiers: [{ id: 10, upTo: null, price: 3500 }],
  waterPrice: 20000,
  waterBillingType: 'PER_M3',
  invoiceDueDay: 10,
  createdAt: '2026-10-02T00:00:00Z',
  _count: { rooms: 3 },
};

const missingTierBuilding: Building = {
  id: 3,
  name: 'Chung cư mini Lê Thanh Nghị',
  address: 'Ngõ 40 Lê Thanh Nghị',
  description: null,
  electricityPrice: 3800,
  electricityTiers: [],
  waterPrice: 100000,
  waterBillingType: 'PER_PERSON',
  invoiceDueDay: 5,
  createdAt: '2026-10-03T00:00:00Z',
  _count: { rooms: 0 },
};

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: query.startsWith('(min-width:'),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  const getStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => getStyle(element));
  vi.mocked(buildingsApi.list).mockResolvedValue([tieredBuilding, flatBuilding, missingTierBuilding]);
  vi.mocked(buildingsApi.openInvoicesCount).mockResolvedValue({ count: 0 });
  vi.mocked(buildingsApi.updatePricing).mockResolvedValue(tieredBuilding);
  vi.mocked(buildingsApi.update).mockResolvedValue(missingTierBuilding);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function renderPage(url = '/buildings') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ConfigProvider theme={{ token: { motion: false } }}>
        <App>
          <MemoryRouter initialEntries={[url]}><BuildingsPage /></MemoryRouter>
        </App>
      </ConfigProvider>
    </QueryClientProvider>,
  );
}

function displayAmount(amount: number) {
  return formatVND(amount).replace(/\s/g, ' ');
}

it('hiển thị đúng 3 trạng thái giá điện: bậc thang, cố định và chưa cấu hình bậc thang', async () => {
  renderPage();

  const tieredRow = (await screen.findByText('Nhà trọ Bách Khoa')).closest('tr')!;
  expect(within(tieredRow).getByText(`3 bậc (${displayAmount(2000)} – ${displayAmount(3000)})`)).toBeTruthy();

  const flatRow = screen.getByText('Nhà trọ Giải Phóng').closest('tr')!;
  expect(within(flatRow).getByText(`${displayAmount(3500)}/kWh`)).toBeTruthy();

  const missingRow = screen.getByText('Chung cư mini Lê Thanh Nghị').closest('tr')!;
  expect(within(missingRow).getByText(`${displayAmount(3800)}/kWh`)).toBeTruthy();
  expect(within(missingRow).getByText('Chưa cấu hình bậc thang')).toBeTruthy();
});

it('mở UtilityPricingDrawer khi bấm nút Tùy chỉnh giá điện nước và gọi updatePricing khi lưu', async () => {
  renderPage();

  const row = (await screen.findByText('Nhà trọ Bách Khoa')).closest('tr')!;
  fireEvent.click(within(row).getByRole('button', { name: 'Tùy chỉnh giá điện nước' }));

  const dialog = await screen.findByRole('dialog', { name: 'Tùy chỉnh giá điện nước — Nhà trọ Bách Khoa' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu bảng giá' }));

  await waitFor(() => {
    expect(buildingsApi.updatePricing).toHaveBeenCalledWith(1, {
      electricityPrice: 2000,
      electricityTiers: ELECTRICITY_PRESETS.simple3,
      waterPrice: 25000,
      waterBillingType: 'PER_M3',
    });
  });
});

it('khi sửa tòa nhà chưa có bậc thang (missing) qua BuildingFormModal vẫn gửi kèm electricityTiers cố định', async () => {
  renderPage();

  const missingRow = (await screen.findByText('Chung cư mini Lê Thanh Nghị')).closest('tr')!;
  fireEvent.click(within(missingRow).getByRole('button', { name: `Sửa ${missingTierBuilding.name}` }));

  const modal = await screen.findByRole('dialog', { name: 'Sửa tòa nhà' });
  fireEvent.click(within(modal).getByRole('button', { name: 'Lưu' }));

  await waitFor(() => {
    expect(buildingsApi.update).toHaveBeenCalledWith(
      3,
      expect.objectContaining({
        electricityPrice: 3800,
        electricityTiers: [{ upTo: null, price: 3800 }],
      }),
    );
  });
});

it('mở bảng giá đúng tòa nhà từ liên kết Ghi chỉ số', async () => {
  renderPage('/buildings?buildingId=2');

  const dialog = await screen.findByRole('dialog', { name: `Tùy chỉnh giá điện nước — ${flatBuilding.name}` });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Hủy' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('không hiển thị các liên kết Ghi chỉ số thừa ở đầu trang và trong cột thao tác', async () => {
  renderPage();

  await screen.findByText('Nhà trọ Bách Khoa');
  expect(screen.getByRole('button', { name: 'Thêm tòa nhà' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /ghi chỉ số/i })).toBeNull();
});

it('T5: đổi tài khoản ngân hàng khi còn hóa đơn chưa trả đủ thì hỏi tài khoản cũ còn nhận tiền không và gửi đúng payload', async () => {
  const bankBuilding: Building = {
    ...flatBuilding,
    bankBin: '970436',
    bankAccountNo: '0123456789',
    bankAccountName: 'NGUYEN VAN CHU',
  };
  vi.mocked(buildingsApi.list).mockResolvedValue([bankBuilding]);
  vi.mocked(buildingsApi.openInvoicesCount).mockResolvedValue({ count: 3 });
  vi.mocked(buildingsApi.update).mockResolvedValue(bankBuilding);

  renderPage();
  const row = (await screen.findByText(bankBuilding.name)).closest('tr')!;
  fireEvent.click(within(row).getByRole('button', { name: `Sửa ${bankBuilding.name}` }));

  const modal = await screen.findByRole('dialog', { name: 'Sửa tòa nhà' });
  const accountInput = within(modal).getByLabelText(/^Số tài khoản/);
  fireEvent.change(accountInput, { target: { value: '0987654321' } });
  fireEvent.blur(accountInput);

  expect(await within(modal).findByText('Tòa nhà đang có 3 hóa đơn chưa thanh toán đủ dùng tài khoản cũ.')).toBeTruthy();
  fireEvent.click(within(modal).getByRole('radio', { name: /Đã ngừng nhận/ }));
  fireEvent.click(within(modal).getByRole('button', { name: 'Lưu' }));

  await waitFor(() => {
    expect(buildingsApi.update).toHaveBeenCalledWith(
      bankBuilding.id,
      expect.objectContaining({
        bankBin: '970436',
        bankAccountNo: '0987654321',
        bankAccountName: 'NGUYEN VAN CHU',
        oldAccountStillValid: false,
      }),
    );
  });
});

it('T5: từ chối lưu khi nhập thiếu một trường ngân hàng', async () => {
  renderPage();
  const row = (await screen.findByText(flatBuilding.name)).closest('tr')!;
  fireEvent.click(within(row).getByRole('button', { name: `Sửa ${flatBuilding.name}` }));

  const modal = await screen.findByRole('dialog', { name: 'Sửa tòa nhà' });
  const accountInput = within(modal).getByLabelText(/^Số tài khoản/);
  fireEvent.change(accountInput, { target: { value: '0123456789' } });
  fireEvent.blur(accountInput);
  fireEvent.click(within(modal).getByRole('button', { name: 'Lưu' }));

  expect(await within(modal).findAllByText(/Vui lòng nhập đầy đủ ngân hàng/)).toBeTruthy();
  expect(buildingsApi.update).not.toHaveBeenCalled();
});
