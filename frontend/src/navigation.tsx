// Danh sách menu của từng vai trò + ai phụ trách trang đó.
// Trang nào chưa làm (`owner` có giá trị) sẽ hiện màn hình "Đang phát triển" chỉ rõ người phụ trách và tuần làm.
// Làm xong trang nào: thêm route thật trong router.tsx rồi XÓA owner/week ở đây.
import {
  AlertOutlined,
  BankOutlined,
  DashboardOutlined,
  FileDoneOutlined,
  FileTextOutlined,
  HomeOutlined,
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
  relatedPath?: string;
  owner?: string;
  week?: number;
}

export const landlordNav: NavItem[] = [
  { path: '/', label: 'Tổng quan', icon: <DashboardOutlined /> },
  { path: '/rooms', label: 'Phòng', icon: <HomeOutlined />, group: 'Cho thuê' },
  { path: '/tenants', label: 'Khách thuê', icon: <TeamOutlined />, group: 'Cho thuê' },
  { path: '/contracts', label: 'Hợp đồng', icon: <FileDoneOutlined />, group: 'Cho thuê' },
  { path: '/meter-readings', label: 'Ghi chỉ số điện nước', icon: <ThunderboltOutlined />, group: 'Thu tiền' },
  { path: '/invoices', label: 'Hóa đơn', icon: <FileTextOutlined />, group: 'Thu tiền' },
  { path: '/maintenance', label: 'Sự cố', icon: <ToolOutlined />, group: 'Vận hành' },
  { path: '/buildings', label: 'Tòa nhà và dịch vụ', icon: <BankOutlined />, group: 'Cài đặt', relatedPath: '/services' },
];

export const tenantNav: NavItem[] = [
  { path: '/portal', label: 'Trang chủ', icon: <HomeOutlined /> },
  { path: '/portal/invoices', label: 'Hóa đơn', icon: <FileTextOutlined /> },
  { path: '/portal/contract', label: 'Hợp đồng', icon: <FileDoneOutlined /> },
  { path: '/portal/maintenance', label: 'Báo sự cố', icon: <AlertOutlined /> },
];
