// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Building } from '../../types';
import { formatVND } from '../../utils/format';
import { UtilityPricingDrawer } from './UtilityPricingDrawer';
import { ELECTRICITY_PRESETS } from './utilityPricing.utils';

const building: Building = {
  id: 4, name: 'Tòa A', address: 'Hà Nội', description: null,
  electricityPrice: 2000,
  electricityTiers: ELECTRICITY_PRESETS.simple3.map((tier, index) => ({ ...tier, id: index + 1 })),
  waterPrice: 25000, waterBillingType: 'PER_M3', invoiceDueDay: 5,
  createdAt: '2026-10-01T00:00:00Z',
};

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: false, addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })));
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  const getStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => getStyle(element));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderDrawer(target = building) {
  const onSubmit = vi.fn();
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <UtilityPricingDrawer building={target} submitting={false} onClose={vi.fn()} onSubmit={onSubmit} />
    </ConfigProvider>,
  );
  return onSubmit;
}

function changeNumber(name: string, value: string) {
  fireEvent.change(screen.getByRole('spinbutton', { name }), { target: { value } });
}

function displayAmount(amount: number) {
  return formatVND(amount).replace(/\s/g, ' ');
}

it('mở bảng giá đã lưu và tính thử 130 kWh, 5 m³', () => {
  renderDrawer();
  expect(screen.getByRole('dialog', { name: 'Tùy chỉnh giá điện nước — Tòa A' })).toBeTruthy();
  expect(screen.getByText('Bậc 3')).toBeTruthy();
  expect(screen.getByText('Trên 100 kWh (không giới hạn)')).toBeTruthy();
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Điện tiêu thụ thử (kWh)' }).value).toBe('130');
  expect(within(screen.getByRole('row', { name: /Trên 100 kWh/ })).getByText(displayAmount(90000))).toBeTruthy();
  expect(screen.getByText(displayAmount(315000))).toBeTruthy();
  expect(screen.getByText(displayAmount(440000))).toBeTruthy();
});

it('chuyển sang giá cố định, áp dụng EVN 6 bậc rồi thêm và xóa bậc', () => {
  renderDrawer();
  fireEvent.click(screen.getByRole('radio', { name: 'Giá cố định (1 mức)' }));
  expect(screen.getByRole('spinbutton', { name: 'Giá điện (đ/kWh)' })).toBeTruthy();
  expect(screen.queryByText('Bậc 2')).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: 'Giá bậc thang lũy tiến' }));
  fireEvent.click(screen.getByRole('button', { name: 'EVN 6 bậc' }));
  expect(screen.getByText('Trên 400 kWh (không giới hạn)')).toBeTruthy();
  expect(screen.getByText('Bậc 6')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /Thêm bậc/ }));
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Mốc kWh Bậc 6' }).value).toBe('450');
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Giá điện Bậc 6 (đ/kWh)' }).value).toBe('3.302');
  expect(screen.getByText('Bậc 7')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Xóa Bậc 7' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Xóa Bậc 6' }));
  expect(screen.queryByText('Bậc 7')).toBeNull();
});

it('hiển thị lỗi và chặn lưu khi mốc trùng với bậc trước', () => {
  const onSubmit = renderDrawer();
  changeNumber('Mốc kWh Bậc 2', '50');
  expect(screen.getByRole('alert').textContent).toContain('Mốc kWh của các bậc phải tăng dần');
  const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Lưu bảng giá' });
  expect(save.disabled).toBe(true);
  fireEvent.click(save);
  expect(onSubmit).not.toHaveBeenCalled();
  changeNumber('Mốc kWh Bậc 2', '75');
  expect(save.disabled).toBe(false);
});

it('gửi đúng bảng giá đã chỉnh sửa, bỏ id các bậc', () => {
  const onSubmit = renderDrawer();
  changeNumber('Giá điện Bậc 1 (đ/kWh)', '2.200');
  fireEvent.click(screen.getByRole('radio', { name: 'Theo đầu người' }));
  expect(screen.getByRole('alert').textContent).toContain('Lập hóa đơn tự động hiện yêu cầu tính nước theo m³');
  changeNumber('Giá nước (đ/người/tháng)', '30.000');
  changeNumber('Số người thử', '4');
  expect(screen.getByText(displayAmount(445000))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bảng giá' }));
  expect(onSubmit).toHaveBeenCalledWith(building.id, {
    electricityPrice: 2200,
    electricityTiers: [{ upTo: 50, price: 2200 }, ...ELECTRICITY_PRESETS.simple3.slice(1)],
    waterBillingType: 'PER_PERSON', waterPrice: 30000,
  });
});

it('dùng giá cũ nếu tòa nhà chưa có bậc và lưu thành một bậc không giới hạn', () => {
  const onSubmit = renderDrawer({ ...building, electricityPrice: 3500, electricityTiers: [] });
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Giá điện (đ/kWh)' }).value).toBe('3.500');
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bảng giá' }));
  expect(onSubmit).toHaveBeenCalledWith(building.id, {
    electricityPrice: 3500,
    electricityTiers: [{ upTo: null, price: 3500 }],
    waterBillingType: 'PER_M3', waterPrice: 25000,
  });
});

it('hiển thị đúng nhãn "Từ 0 đến" ở Bậc 1 và "Mọi mức tiêu thụ (không giới hạn)" khi xóa hết bậc giới hạn', () => {
  renderDrawer();
  expect(screen.getByText('Từ 0 đến')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Xóa Bậc 1' }));
  fireEvent.click(screen.getByRole('button', { name: 'Xóa Bậc 1' }));
  expect(screen.getByText('Mọi mức tiêu thụ (không giới hạn)')).toBeTruthy();
});

it('báo lỗi rõ ràng và chặn lưu khi xóa trắng mốc kWh của bậc giới hạn', () => {
  const onSubmit = renderDrawer();
  changeNumber('Mốc kWh Bậc 1', '');
  const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Lưu bảng giá' });
  expect(save.disabled).toBe(true);
  expect(screen.getByRole('alert').textContent).toMatch(/nhập mốc kWh|Mốc kWh/i);
  fireEvent.click(save);
  expect(onSubmit).not.toHaveBeenCalled();
});

it('khóa nút Thêm bậc khi đạt tối đa 10 bậc', () => {
  const tenTiers = [
    ...Array.from({ length: 9 }, (_, i) => ({ id: i + 1, upTo: (i + 1) * 50, price: 2000 + i * 100 })),
    { id: 10, upTo: null, price: 3500 },
  ];
  renderDrawer({ ...building, electricityTiers: tenTiers });
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /Thêm bậc/ }).disabled).toBe(true);
});

it('vô hiệu hóa nút Hủy và chặn submit khi submitting=true', () => {
  const onSubmit = vi.fn();
  const onClose = vi.fn();
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <UtilityPricingDrawer building={building} submitting={true} onClose={onClose} onSubmit={onSubmit} />
    </ConfigProvider>,
  );
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Hủy' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bảng giá' }));
  expect(onSubmit).not.toHaveBeenCalled();
});

it('reset lại state khi chuyển sang tòa nhà khác', () => {
  const onSubmit = vi.fn();
  const flatTarget: Building = {
    ...building,
    id: 9,
    name: 'Tòa B',
    electricityPrice: 4000,
    electricityTiers: [{ id: 99, upTo: null, price: 4000 }],
    waterPrice: 18000,
  };
  const { rerender } = render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <UtilityPricingDrawer building={building} submitting={false} onClose={vi.fn()} onSubmit={onSubmit} />
    </ConfigProvider>,
  );
  expect(screen.getByText('Bậc 3')).toBeTruthy();

  rerender(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <UtilityPricingDrawer building={flatTarget} submitting={false} onClose={vi.fn()} onSubmit={onSubmit} />
    </ConfigProvider>,
  );
  expect(screen.getByRole('dialog', { name: 'Tùy chỉnh giá điện nước — Tòa B' })).toBeTruthy();
  expect(screen.queryByText('Bậc 3')).toBeNull();
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Giá điện (đ/kWh)' }).value).toBe('4.000');
});

it('giữ nguyên ô của bậc còn lại và dùng mốc hợp lệ gần nhất khi thêm bậc', () => {
  renderDrawer();
  fireEvent.click(screen.getByRole('button', { name: 'EVN 6 bậc' }));
  const retained = screen.getByRole('spinbutton', { name: 'Mốc kWh Bậc 3' });
  fireEvent.click(screen.getByRole('button', { name: 'Xóa Bậc 2' }));
  expect(screen.getByRole('spinbutton', { name: 'Mốc kWh Bậc 2' })).toBe(retained);

  changeNumber('Mốc kWh Bậc 4', '');
  fireEvent.click(screen.getByRole('button', { name: /Thêm bậc/ }));
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Mốc kWh Bậc 5' }).value).toBe('350');
});

it('chặn lưu khi xóa giá điện hoặc nước và chấp nhận khi nhập số 0', () => {
  const onSubmit = renderDrawer({ ...building, electricityTiers: [] });
  const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Lưu bảng giá' });
  changeNumber('Giá điện (đ/kWh)', '');
  expect(save.disabled).toBe(true);
  changeNumber('Giá điện (đ/kWh)', '0');
  expect(save.disabled).toBe(false);
  changeNumber('Giá nước (đ/m³)', '');
  expect(save.disabled).toBe(true);
  changeNumber('Giá nước (đ/m³)', '0');
  expect(save.disabled).toBe(false);
  fireEvent.click(save);
  expect(onSubmit).toHaveBeenCalledWith(building.id, {
    electricityPrice: 0, electricityTiers: [{ upTo: null, price: 0 }], waterPrice: 0, waterBillingType: 'PER_M3',
  });
});
