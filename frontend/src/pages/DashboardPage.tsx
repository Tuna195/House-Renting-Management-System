import { useQuery } from '@tanstack/react-query';
import { BankOutlined, HomeOutlined, RightOutlined } from '@ant-design/icons';
import { Card, Statistic } from 'antd';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { buildingsApi } from '../api/buildings';
import { PageHeading } from '../components/PageHeading';
import { useAuth } from '../features/auth/AuthContext';

const setupTasks = [
  { path: '/buildings', label: 'Tòa nhà', description: 'Thêm địa chỉ, đặt giá điện nước và ngày đến hạn thanh toán.' },
  { path: '/rooms', label: 'Phòng', description: 'Thêm phòng vào từng tòa nhà, xem phòng trống và giá thuê.' },
  { path: '/tenants', label: 'Khách thuê', description: 'Lưu thông tin người thuê và tạo tài khoản cho khách.' },
  { path: '/contracts', label: 'Hợp đồng', description: 'Gắn khách với phòng, ghi thời hạn thuê và tiền cọc.' },
];

const incidentTasks = [
  { path: '/services', label: 'Dịch vụ', description: 'Đặt phí như Internet, giữ xe hoặc vệ sinh để gắn vào hợp đồng.' },
  { path: '/maintenance', label: 'Xử lý sự cố', description: 'Xem báo hỏng của khách thuê và cập nhật tiến độ sửa chữa.' },
];

type Task = { path: string; label: string; description: string };

function TaskList({ tasks, plain }: { tasks: Task[]; plain?: boolean }) {
  const List = plain ? 'ul' : 'ol';
  return (
    <List className={plain ? 'task-list task-list--plain' : 'task-list'}>
      {tasks.map(({ path, label, description }) => (
        <li key={label}>
          <Link className="task-link" to={path}>
            <span className="task-link-body">
              <span className="task-link-title">{label}</span>
              <span className="task-link-desc">{description}</span>
            </span>
            <RightOutlined className="task-link-arrow" aria-hidden />
          </Link>
        </li>
      ))}
    </List>
  );
}

function StatCard({ to, icon, title, value, loading }: { to: string; icon: ReactNode; title: string; value?: number; loading: boolean }) {
  return (
    <Link className="stat-card" to={to}>
      <span className="stat-card-icon" aria-hidden>{icon}</span>
      <Statistic title={title} value={value ?? '—'} loading={loading} />
      <RightOutlined className="task-link-arrow" aria-hidden />
    </Link>
  );
}

const billingTasks = [
  { path: '/buildings', label: 'Đặt giá điện nước', description: 'Kiểm tra bảng giá của tòa nhà và cập nhật khi mức giá thay đổi.' },
  { path: '/meter-readings', label: 'Ghi chỉ số điện nước', description: 'Nhập số công tơ đầu và cuối tháng để tính lượng từng phòng đã dùng.' },
  { path: '/invoices', label: 'Tạo và phát hành hóa đơn', description: 'Tạo hóa đơn nháp cho kỳ, kiểm tra số tiền rồi phát hành.' },
];

export default function DashboardPage() {
  const { user } = useAuth();
  const buildings = useQuery({ queryKey: ['buildings'], queryFn: buildingsApi.list });
  const totalRooms = buildings.data?.reduce((sum, b) => sum + (b._count?.rooms ?? 0), 0);

  return (
    <div className="page-stack">
      <PageHeading title="Tổng quan" description={`Xin chào${user?.fullName ? `, ${user.fullName}` : ''}. Chọn công việc bạn muốn làm bên dưới.`} />
      <div className="dashboard-stats">
        <StatCard to="/buildings" icon={<BankOutlined />} title="Tòa nhà" value={buildings.data?.length} loading={buildings.isLoading} />
        <StatCard to="/rooms" icon={<HomeOutlined />} title="Tổng số phòng" value={totalRooms} loading={buildings.isLoading} />
      </div>
      <div className="dashboard-guides">
        <Card title={<h2>Bắt đầu cho thuê</h2>}><TaskList tasks={setupTasks} /></Card>
        <Card title={<h2>Thu tiền hằng tháng</h2>}><TaskList tasks={billingTasks} /></Card>
        <Card className="dashboard-guides-wide" title={<h2>Việc cần làm khi phát sinh</h2>}><TaskList tasks={incidentTasks} plain /></Card>
      </div>
    </div>
  );
}
