// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildingsApi } from '../../api/buildings';
import { contractsApi } from '../../api/contracts';
import { roomsApi } from '../../api/rooms';
import ContractDetailPage from '../contracts/ContractDetailPage';
import RoomDetailPage from './RoomDetailPage';
import RoomsPage, { RoomMapRedirect } from './RoomsPage';
import { CONTRACT_STATUS, INVOICE_STATUS, ROOM_STATUS } from '../../utils/status';

vi.mock('../../api/buildings', () => ({ buildingsApi: { list: vi.fn() } }));
vi.mock('../../api/rooms', () => ({ roomsApi: { list: vi.fn(), get: vi.fn() } }));
vi.mock('../../api/contracts', () => ({ contractsApi: { get: vi.fn(), update: vi.fn(), end: vi.fn(), history: vi.fn() } }));

beforeEach(() => {
  vi.stubGlobal('innerWidth', 375);
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.startsWith('(max-width:'),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  const getStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => getStyle(element));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('status.ts thống nhất đầy đủ bảng màu trạng thái Phòng, Hợp đồng và Hóa đơn', () => {
  expect(CONTRACT_STATUS.ACTIVE).toEqual({ label: 'Đang hiệu lực', color: 'green' });
  expect(CONTRACT_STATUS.ENDED).toEqual({ label: 'Đã kết thúc', color: 'default' });
  expect(CONTRACT_STATUS.CANCELLED).toEqual({ label: 'Đã hủy', color: 'red' });
  expect(ROOM_STATUS.OCCUPIED.color).toBe('blue');
  expect(INVOICE_STATUS.UNPAID.color).toBe('orange');
});

it('Trang Phòng hiển thị lỗi tiếng Việt kèm nút Thử lại khi không tải được tòa nhà', async () => {
  vi.mocked(buildingsApi.list).mockRejectedValue(new Error('Mất kết nối máy chủ'));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/rooms']}>
        <RoomsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  expect(await screen.findByText('Đã có lỗi xảy ra')).toBeDefined();
  expect(screen.getByRole('button', { name: 'Thử lại' })).toBeDefined();
  expect(screen.queryByText(/Chưa có tòa nhà nào/i)).toBeNull();
});

it('giữ tòa nhà khi mở liên kết sơ đồ cũ và khi chuyển sang danh sách', async () => {
  const building = {
    id: 1, name: 'Tòa A', address: 'Hà Nội', description: null, electricityPrice: 3000,
    waterPrice: 20000, waterBillingType: 'PER_M3' as const, invoiceDueDay: 5, createdAt: '',
  };
  vi.mocked(buildingsApi.list).mockResolvedValue([building, { ...building, id: 2, name: 'Tòa B' }]);
  vi.mocked(roomsApi.list).mockResolvedValue([{
    id: 7, buildingId: 2, name: 'P201', floor: 2, baseRent: 2000000, area: null,
    maxOccupants: 2, status: 'VACANT', createdAt: '',
  }]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/room-map?buildingId=2']}>
        <Routes>
          <Route path="/room-map" element={<RoomMapRedirect />} />
          <Route path="/rooms" element={<RoomsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  expect((await screen.findByRole('link', { name: /Phòng P201/ })).getAttribute('href')).toBe('/rooms/7');
  expect(roomsApi.list).toHaveBeenCalledWith({ buildingId: 2, status: undefined });
  fireEvent.click(screen.getByRole('radio', { name: 'Danh sách' }));
  expect(await screen.findByRole('columnheader', { name: 'Diện tích' })).toBeDefined();
  expect(screen.getByRole('link', { name: 'P201' }).getAttribute('href')).toBe('/rooms/7');
  expect(roomsApi.list).not.toHaveBeenCalledWith(expect.objectContaining({ buildingId: 1 }));
});

it('RoomDetailPage chặn ngay URL có ID sai định dạng (/rooms/01) bằng màn hình 404 tiếng Việt không gọi API', () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/rooms/01']}>
        <Routes>
          <Route path="/rooms/:id" element={<RoomDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  expect(screen.getByText('Không tìm thấy phòng')).toBeDefined();
  expect(screen.getByText('Đường dẫn không hợp lệ')).toBeDefined();
  expect(roomsApi.get).not.toHaveBeenCalled();
});

it('ContractDetailPage hiển thị đúng nhãn và màu trạng thái từ CONTRACT_STATUS khi hợp đồng đã hủy', async () => {
  vi.mocked(contractsApi.history).mockResolvedValue([]);
  vi.mocked(contractsApi.get).mockResolvedValue({
    id: 9,
    roomId: 1,
    startDate: '2026-09-01T00:00:00.000Z',
    endDate: '2026-10-01T00:00:00.000Z',
    rentPrice: 3000000,
    deposit: 3000000,
    status: 'CANCELLED',
    room: { id: 1, name: 'P101', buildingId: 1, maxOccupants: 2, building: { id: 1, name: 'Nhà trọ Bách Khoa' } },
    tenants: [],
    services: [],
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/contracts/9']}>
        <Routes>
          <Route path="/contracts/:id" element={<ContractDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  const tag = await screen.findByText('Đã hủy');
  expect(tag.className).toContain('ant-tag-red');
});

it('ContractDetailPage hiển thị lịch sử sửa hợp đồng: lý do, giá trị cũ → mới', async () => {
  vi.mocked(contractsApi.get).mockResolvedValue({
    id: 9, roomId: 1, startDate: '2026-09-01T00:00:00.000Z', endDate: null, rentPrice: 3500000, deposit: 3000000, status: 'ACTIVE',
    room: { id: 1, name: 'P101', buildingId: 1, maxOccupants: 2, building: { id: 1, name: 'Nhà trọ Bách Khoa' } },
    tenants: [], services: [],
  });
  vi.mocked(contractsApi.history).mockResolvedValue([{
    id: 1, action: 'UPDATED', actorName: 'Chủ nhà A', reason: 'Tăng giá theo phụ lục', createdAt: '2026-12-20T03:00:00.000Z',
    changes: [
      { field: 'rentPrice', label: 'Giá thuê', from: 3000000, to: 3500000 },
      { field: 'startDate', label: 'Ngày bắt đầu', from: '2026-09-15', to: '2026-09-01' },
    ],
  }]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/contracts/9']}>
        <Routes>
          <Route path="/contracts/:id" element={<ContractDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  expect(await screen.findByText('Sửa hợp đồng')).toBeDefined();
  expect(screen.getByText('Tăng giá theo phụ lục')).toBeDefined();
  expect(screen.getByText('15/09/2026')).toBeDefined();
  expect(screen.getByText('01/09/2026', { selector: 'b' })).toBeDefined();
  expect(screen.getByText(/3\.500\.000/, { selector: 'b' })).toBeDefined();
});
