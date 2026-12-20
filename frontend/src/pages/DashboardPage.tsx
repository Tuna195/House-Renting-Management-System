// Trang Tổng quan của chủ nhà.
// - Số liệu thật từ GET /dashboard/summary (TV1 — Tuần 6): trạng thái phòng, tiền thu, quá hạn, sự cố, hợp đồng sắp hết hạn
// - Giao diện thẻ số liệu và danh sách công việc theo bản chuẩn hóa UI của TV3 (PR #15)
import { useQuery } from '@tanstack/react-query';
import {
  CalendarOutlined,
  DollarOutlined,
  HomeOutlined,
  RightOutlined,
  ToolOutlined,
  WalletOutlined,
} from '@ant-design/icons';
import { Alert, Button, Card, Col, Empty, List, Progress, Row, Skeleton, Statistic, Tag } from 'antd';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getErrorMessage } from '../api/client';
import { dashboardApi } from '../api/dashboard';
import { InvoiceStatusTag } from '../components/InvoiceStatusTag';
import { PageHeading } from '../components/PageHeading';
import { useAuth } from '../features/auth/AuthContext';
import { formatInvoiceDate } from '../features/invoices/invoiceDates';
import { formatDate, formatPeriod, formatVND } from '../utils/format';
import { maintenanceStatusMap } from '../utils/status';

type Task = { path: string; label: string; description: string };

const setupTasks: Task[] = [
  { path: '/buildings', label: 'Tòa nhà', description: 'Thêm địa chỉ, đặt giá điện nước và ngày đến hạn thanh toán.' },
  { path: '/rooms', label: 'Phòng', description: 'Thêm phòng vào từng tòa nhà, xem phòng trống và giá thuê.' },
  { path: '/tenants', label: 'Khách thuê', description: 'Lưu thông tin người thuê và tạo tài khoản cho khách.' },
  { path: '/contracts', label: 'Hợp đồng', description: 'Gắn khách với phòng, ghi thời hạn thuê và tiền cọc.' },
];

const billingTasks: Task[] = [
  { path: '/buildings', label: 'Đặt giá điện nước', description: 'Kiểm tra bảng giá của tòa nhà và cập nhật khi mức giá thay đổi.' },
  { path: '/meter-readings', label: 'Ghi chỉ số điện nước', description: 'Nhập số công tơ đầu và cuối tháng để tính lượng từng phòng đã dùng.' },
  { path: '/invoices', label: 'Tạo và phát hành hóa đơn', description: 'Tạo hóa đơn nháp cho kỳ, kiểm tra số tiền rồi phát hành.' },
];

const incidentTasks: Task[] = [
  { path: '/services', label: 'Dịch vụ', description: 'Đặt phí như Internet, giữ xe hoặc vệ sinh để gắn vào hợp đồng.' },
  { path: '/maintenance', label: 'Xử lý sự cố', description: 'Xem báo hỏng của khách thuê và cập nhật tiến độ sửa chữa.' },
];

function TaskList({ tasks, plain }: { tasks: Task[]; plain?: boolean }) {
  const ListTag = plain ? 'ul' : 'ol';
  return (
    <ListTag className={plain ? 'task-list task-list--plain' : 'task-list'}>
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
    </ListTag>
  );
}

/** Các thẻ hướng dẫn công việc (TV3) */
function TaskGuides() {
  return (
    <div className="dashboard-guides">
      <Card title={<h2>Bắt đầu cho thuê</h2>}><TaskList tasks={setupTasks} /></Card>
      <Card title={<h2>Thu tiền hằng tháng</h2>}><TaskList tasks={billingTasks} /></Card>
      <Card className="dashboard-guides-wide" title={<h2>Việc cần làm khi phát sinh</h2>}><TaskList tasks={incidentTasks} plain /></Card>
    </div>
  );
}

/** Ô số liệu: cả ô là link sang trang chi tiết, dòng mô tả nhỏ bên dưới con số */
function StatCard({
  to,
  icon,
  title,
  value,
  footer,
}: {
  to: string;
  icon: ReactNode;
  title: string;
  value: number | string;
  footer?: ReactNode;
}) {
  return (
    <Link className="stat-card" to={to}>
      <span className="stat-card-icon" aria-hidden>{icon}</span>
      <span className="stat-card-body">
        <Statistic title={title} value={value} />
        {footer && <span className="stat-card-footer">{footer}</span>}
      </span>
      <RightOutlined className="task-link-arrow" aria-hidden />
    </Link>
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

      <div className="dashboard-stats">
        <StatCard
          to="/room-map"
          icon={<HomeOutlined />}
          title="Trạng thái phòng"
          value={`${rooms.occupancyRate}%`}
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
        <StatCard
          to="/invoices"
          icon={<WalletOutlined />}
          title="Đã thu tháng này"
          value={formatVND(data.collectedThisMonth)}
          footer={<small>Tổng các khoản thanh toán ghi nhận trong tháng</small>}
        />
        <StatCard
          to="/invoices"
          icon={<DollarOutlined />}
          title="Còn phải thu"
          value={formatVND(data.outstanding)}
          footer={
            data.overdueCount > 0 ? (
              <Tag color="red">{data.overdueCount} hóa đơn quá hạn</Tag>
            ) : (
              <small>Không có hóa đơn quá hạn</small>
            )
          }
        />
        <StatCard
          to="/maintenance"
          icon={<ToolOutlined />}
          title="Sự cố chưa xử lý xong"
          value={data.openMaintenanceCount}
        />
        <StatCard
          to="/contracts"
          icon={<CalendarOutlined />}
          title="HĐ hết hạn trong 30 ngày"
          value={data.expiringContractsCount}
        />
      </div>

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
                        Hạn đóng: {formatInvoiceDate(inv.dueDate)}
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
