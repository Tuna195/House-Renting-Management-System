// Danh sách menu của từng vai trò + ai phụ trách trang đó.
// Trang nào chưa làm (`owner` có giá trị) sẽ hiện màn hình "Đang phát triển" chỉ rõ người phụ trách và tuần làm.
// Làm xong trang nào: thêm route thật trong router.tsx rồi XÓA owner/week ở đây.
import {
  AlertOutlined,
  AppstoreOutlined,
  BankOutlined,
  DashboardOutlined,
  FileDoneOutlined,
  FileTextOutlined,
  HomeOutlined,
  LayoutOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import type { ReactNode } from 'react';

export interface NavItem {
  path: string;
  label: string;
  icon: ReactNode;
  group?: string;
  owner?: string;
  week?: number;
}

export const landlordNav: NavItem[] = [
  { path: '/', label: 'Tổng quan', icon: <DashboardOutlined /> },
  { path: '/buildings', label: 'Tòa nhà', icon: <BankOutlined />, group: 'Quản lý cho thuê' },
  { path: '/rooms', label: 'Phòng', icon: <HomeOutlined />, group: 'Quản lý cho thuê' },
  { path: '/room-map', label: 'Sơ đồ phòng', icon: <LayoutOutlined />, group: 'Quản lý cho thuê' },
  { path: '/tenants', label: 'Khách thuê', icon: <TeamOutlined />, group: 'Quản lý cho thuê' },
  { path: '/contracts', label: 'Hợp đồng', icon: <FileDoneOutlined />, group: 'Quản lý cho thuê' },
  { path: '/services', label: 'Dịch vụ', icon: <AppstoreOutlined />, group: 'Quản lý cho thuê' },
  { path: '/meter-readings', label: 'Ghi chỉ số điện nước', icon: <ThunderboltOutlined />, group: 'Thu tiền hằng tháng' },
  { path: '/invoices', label: 'Hóa đơn', icon: <FileTextOutlined />, group: 'Thu tiền hằng tháng' },
  { path: '/maintenance', label: 'Xử lý sự cố', icon: <ToolOutlined />, group: 'Vận hành' },
];

export const tenantNav: NavItem[] = [
  { path: '/portal', label: 'Trang chủ', icon: <HomeOutlined /> },
  { path: '/portal/invoices', label: 'Hóa đơn', icon: <FileTextOutlined />, owner: 'TV4', week: 5 },
  { path: '/portal/contract', label: 'Hợp đồng', icon: <FileDoneOutlined />, owner: 'TV4', week: 5 },
  { path: '/portal/maintenance', label: 'Báo sự cố', icon: <AlertOutlined /> },
];
