import { useQuery } from '@tanstack/react-query';
import { Card, Col, Row, Statistic } from 'antd';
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
      <Row gutter={[16, 16]}>
        <Col xs={12}>
          <Card loading={buildings.isLoading} size="small">
            <Statistic title={<Link to="/buildings">Tòa nhà</Link>} value={buildings.data?.length ?? '—'} />
          </Card>
        </Col>
        <Col xs={12}>
          <Card loading={buildings.isLoading} size="small">
            <Statistic title={<Link to="/rooms">Tổng số phòng</Link>} value={totalRooms ?? '—'} />
          </Card>
        </Col>
      </Row>
      <div className="dashboard-guides">
        <Card title={<h2>Bắt đầu cho thuê</h2>}>
          <ol className="task-list">
            {setupTasks.map(({ path, label, description }) => (
              <li key={path}><Link to={path}>{label}</Link><p>{description}</p></li>
            ))}
          </ol>
        </Card>
        <Card title={<h2>Thu tiền hằng tháng</h2>}>
          <ol className="task-list">
            {billingTasks.map(({ path, label, description }) => (
              <li key={path}><Link to={path}>{label}</Link><p>{description}</p></li>
            ))}
          </ol>
        </Card>
      </div>
      <Card title={<h2>Việc cần làm khi phát sinh</h2>}>
        <ul className="task-list task-list--plain">
          <li><Link to="/services">Dịch vụ</Link><p>Đặt phí như Internet, giữ xe hoặc vệ sinh để gắn vào hợp đồng.</p></li>
          <li><Link to="/maintenance">Xử lý sự cố</Link><p>Xem báo hỏng của khách thuê và cập nhật tiến độ sửa chữa.</p></li>
        </ul>
      </Card>
    </div>
  );
}
