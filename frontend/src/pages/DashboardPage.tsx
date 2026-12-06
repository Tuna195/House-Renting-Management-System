// Trang Tổng quan của chủ nhà.
// - Số liệu thật từ GET /dashboard/summary (TV1 — Tuần 6): lấp đầy, tiền thu, quá hạn, sự cố, hợp đồng sắp hết hạn
// - Các thẻ hướng dẫn công việc (TV3): giữ nguyên để chủ nhà mới biết bắt đầu từ đâu
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Col, Empty, List, Progress, Row, Skeleton, Statistic, Tag } from 'antd';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getErrorMessage } from '../api/client';
import { dashboardApi } from '../api/dashboard';
import { InvoiceStatusTag } from '../components/InvoiceStatusTag';
import { PageHeading } from '../components/PageHeading';
import { useAuth } from '../features/auth/AuthContext';
import { formatInvoiceDueDate } from '../features/invoices/invoiceDates';
import { formatDate, formatPeriod, formatVND } from '../utils/format';
import { maintenanceStatusMap } from '../utils/status';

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

/** Ô số liệu: tiêu đề là link sang trang chi tiết, dòng mô tả nhỏ bên dưới */
function StatCard({ to, title, value, footer }: { to: string; title: string; value: ReactNode; footer?: ReactNode }) {
  return (
    <Card size="small" style={{ height: '100%' }}>
      <Statistic title={<Link to={to}>{title}</Link>} valueRender={() => value} />
      {footer && <div style={{ marginTop: 8 }}>{footer}</div>}
    </Card>
  );
}

/** Các thẻ hướng dẫn công việc của TV3 */
function TaskGuides() {
  return (
    <>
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
    </>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['dashboard'],
    queryFn: dashboardApi.summary,
  });

  const heading = (
    <PageHeading
      title="Tổng quan"
      description={`Xin chào${user?.fullName ? `, ${user.fullName}` : ''}. Chọn công việc bạn muốn làm bên dưới.`}
    />
  );

  if (isLoading) {
    return (
      <div className="page-stack">
        {heading}
        <Card>
          <Skeleton active paragraph={{ rows: 6 }} />
        </Card>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="page-stack">
        {heading}
        <Alert
          type="error"
          showIcon
          message={getErrorMessage(error)}
          action={
            <Button size="small" onClick={() => void refetch()}>
              Thử lại
            </Button>
          }
        />
        <TaskGuides />
      </div>
    );
  }

  const { rooms } = data;

  // Chủ nhà mới đăng ký: chưa có phòng → chưa có số liệu, chỉ hiện hướng dẫn bắt đầu
  if (rooms.total === 0) {
    return (
      <div className="page-stack">
        {heading}
        <Card>
          <Empty description="Chưa có phòng nào. Hãy thêm tòa nhà rồi thêm phòng để bắt đầu quản lý." />
        </Card>
        <TaskGuides />
      </div>
    );
  }

  return (
    <div className="page-stack">
      {heading}

      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} lg={8}>
          <StatCard
            to="/room-map"
            title="Tỷ lệ lấp đầy"
            value={<span style={{ fontSize: 24 }}>{rooms.occupancyRate}%</span>}
            footer={
              <>
                <Progress percent={rooms.occupancyRate} showInfo={false} size="small" />
                <small>
                  {rooms.OCCUPIED}/{rooms.total} phòng đang thuê · {rooms.VACANT} trống
                  {rooms.MAINTENANCE > 0 && ` · ${rooms.MAINTENANCE} sửa chữa`}
                </small>
              </>
            }
          />
        </Col>
        <Col xs={24} sm={12} lg={8}>
          <StatCard
            to="/invoices"
            title="Đã thu tháng này"
            value={<span style={{ fontSize: 24 }}>{formatVND(data.collectedThisMonth)}</span>}
            footer={<small>Tổng các khoản thanh toán ghi nhận trong tháng</small>}
          />
        </Col>
        <Col xs={24} sm={12} lg={8}>
          <StatCard
            to="/invoices"
            title="Còn phải thu"
            value={<span style={{ fontSize: 24 }}>{formatVND(data.outstanding)}</span>}
            footer={
              data.overdueCount > 0 ? (
                <Tag color="red">{data.overdueCount} hóa đơn quá hạn</Tag>
              ) : (
                <small>Không có hóa đơn quá hạn</small>
              )
            }
          />
        </Col>
        <Col xs={12} lg={8}>
          <StatCard
            to="/maintenance"
            title="Sự cố chưa xử lý xong"
            value={<span style={{ fontSize: 24 }}>{data.openMaintenanceCount}</span>}
          />
        </Col>
        <Col xs={12} lg={8}>
          <StatCard
            to="/contracts"
            title="HĐ hết hạn trong 30 ngày"
            value={<span style={{ fontSize: 24 }}>{data.expiringContractsCount}</span>}
          />
        </Col>
      </Row>

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={14}>
          <Card title={<h2>Hóa đơn quá hạn</h2>} extra={<Link to="/invoices">Xem tất cả</Link>}>
            <List
              dataSource={data.overdueInvoices}
              locale={{ emptyText: <Empty description="Không có hóa đơn quá hạn" /> }}
              renderItem={(inv) => (
                <List.Item
                  style={{ cursor: 'pointer' }}
                  onClick={() => navigate(`/invoices/${inv.id}`)}
                  extra={
                    <div style={{ textAlign: 'right' }}>
                      <b>{formatVND(inv.remaining)}</b>
                      <br />
                      <InvoiceStatusTag status={inv.status} overdue />
                    </div>
                  }
                >
                  <List.Item.Meta
                    title={
                      <Link to={`/invoices/${inv.id}`}>
                        {inv.room.name} · {formatPeriod(inv.period)}
                      </Link>
                    }
                    description={
                      <>
                        {inv.room.building.name}
                        {inv.primaryTenant && ` · ${inv.primaryTenant.fullName} (${inv.primaryTenant.phone})`}
                        <br />
                        Hạn đóng: {formatInvoiceDueDate(inv.dueDate)}
                      </>
                    }
                  />
                </List.Item>
              )}
            />
          </Card>
        </Col>
        <Col xs={24} lg={10}>
          <Card title={<h2>Sự cố mới</h2>} extra={<Link to="/maintenance">Xem tất cả</Link>}>
            <List
              dataSource={data.recentMaintenance}
              locale={{ emptyText: <Empty description="Không có sự cố nào đang chờ" /> }}
              renderItem={(m) => (
                <List.Item
                  style={{ cursor: 'pointer' }}
                  onClick={() => navigate('/maintenance')}
                  extra={<Tag color={maintenanceStatusMap[m.status].color}>{maintenanceStatusMap[m.status].label}</Tag>}
                >
                  <List.Item.Meta
                    title={m.title}
                    description={`${m.room.name} · ${m.room.building.name} · ${formatDate(m.createdAt)}`}
                  />
                </List.Item>
              )}
            />
          </Card>
        </Col>
      </Row>

      <TaskGuides />
    </div>
  );
}
