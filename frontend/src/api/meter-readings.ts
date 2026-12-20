/** Kiểu dữ liệu và lời gọi HTTP dùng chung cho trang nhập chỉ số điện nước. */
import { api } from './client';
/** Một dòng chỉ số gửi khi lưu; cùng cấu trúc chỉ số được dùng để hiển thị dữ liệu đã đọc. */
export interface Reading { roomId: number; electricStart: number; electricEnd: number; waterStart: number; waterEnd: number }
/** Phòng cùng dữ liệu kỳ hiện tại, lịch sử gần nhất và quyền chỉnh sửa do backend xác định. */
/** Hợp đồng giao với tháng đang ghi: dùng để nhắc chỉ số bàn giao khi khách vào/trả phòng giữa tháng. */
export interface MeterRowContract {
  id: number;
  startDate: string;
  endDate: string | null;
  moveInElectric: number | null;
  moveInWater: number | null;
  moveOutElectric: number | null;
  moveOutWater: number | null;
}
export interface MeterRow {
  room: { id: number; name: string; floor?: number | null };
  current: Reading | null;
  previous: Reading | null;
  locked: boolean;
  contracts?: MeterRowContract[];
}
export const meterApi = {
  /** Lấy bảng chỉ số theo tòa nhà và tháng, trả trực tiếp phần dữ liệu của response. */
  list: (buildingId: number, period: string) => api.get<MeterRow[]>('/meter-readings', { params: { buildingId, period } }).then((r) => r.data),
  /** Gửi toàn bộ các dòng cần lưu trong một request; trả promise của HTTP response. */
  save: (buildingId: number, period: string, readings: Reading[]) => api.put('/meter-readings/bulk', { buildingId, period, readings }),
};
