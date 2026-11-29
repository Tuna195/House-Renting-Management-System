// Trang Tổng quan của chủ nhà — số liệu từ GET /dashboard/summary (TV1 — Tuần 6).
// Mỗi ô số bấm được để đi tới trang chi tiết tương ứng. Biểu đồ doanh thu 6 tháng làm ở Tuần 8.
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  List,
  Progress,
  Row,
  Skeleton,
  Space,
  Statistic,
  Tag,
  Typography,
} from 'antd';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getErrorMessage } from '../api/client';
import { dashboardApi } from '../api/dashboard';
import { InvoiceStatusTag } from '../components/InvoiceStatusTag';
import { useAuth } from '../features/auth/AuthContext';
import { formatInvoiceDueDate } from '../features/invoices/invoiceDates';
import { formatDate, formatPeriod, formatVND } from '../utils/format';
import { maintenanceStatusMap } from '../utils/status';

/** Ô số liệu: tiêu đề, giá trị to, dòng mô tả nhỏ; bấm cả ô để sang trang khác */
function StatCard({ title, value, footer, to }: { title: string; value: ReactNode; footer?: ReactNode; to: string }) {
  return (
    <Link to={to} style={{ display: 'block', height: '100%' }}>
      <Card hoverable style={{ height: '100%' }}>
        <Statistic title={title} valueRender={() => value} />
        {footer && <div style={{ marginTop: 8 }}>{footer}</div>}
      </Card>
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

  const greeting = <Typography.Title level={4}>Xin chào, {user?.fullName}</Typography.Title>;

  if (isLoading) {
    return (
      <>
        {greeting}
        <Card>
          <Skeleton active paragraph={{ rows: 6 }} />
        </Card>
      </>
    );
  }

  if (isError || !data) {
    return (
      <>
        {greeting}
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
      </>
    );
  }

  const { rooms } = data;

  // Chủ nhà mới đăng ký: chưa có phòng nào → hướng dẫn bước đầu tiên
  if (rooms.total === 0) {
    return (
      <>
        {greeting}
        <Card>
          <Empty description="Chưa có phòng nào. Hãy thêm tòa nhà rồi thêm phòng để bắt đầu quản lý.">
            <Space>
              <Link to="/buildings">
                <Button type="primary">Thêm tòa nhà</Button>
              </Link>
              <Link to="/rooms">
                <Button>Thêm phòng</Button>
              </Link>
            </Space>
          </Empty>
        </Card>
      </>
    );
  }

  return (
    <>
      {greeting}

      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} lg={6}>
          <StatCard
            to="/room-map"
            title="Tỷ lệ lấp đầy"
            value={<span style={{ fontSize: 24 }}>{rooms.occupancyRate}%</span>}
            footer={
              <>
                <Progress percent={rooms.occupancyRate} showInfo={false} size="small" />
                <small>
                  {rooms.OCCUPIED}/{rooms.total} phòng đang thuê
                </small>
              </>
            }
          />
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <StatCard
            to="/room-map"
            title="Phòng trống"
            value={<span style={{ fontSize: 24 }}>{rooms.VACANT}</span>}
            footer={
              <small>
                {rooms.MAINTENANCE > 0 ? `${rooms.MAINTENANCE} phòng đang sửa chữa` : 'Không có phòng đang sửa chữa'}
              </small>
            }
          />
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <StatCard
            to="/invoices"
            title="Đã thu tháng này"
            value={<span style={{ fontSize: 24, color: '#389e0d' }}>{formatVND(data.collectedThisMonth)}</span>}
            footer={<small>Tổng các khoản thanh toán ghi nhận trong tháng</small>}
          />
        </Col>
        <Col xs={24} sm={12} lg={6}>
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
        <Col xs={12} lg={6}>
          <StatCard
            to="/maintenance"
            title="Sự cố chưa xử lý xong"
            value={<span style={{ fontSize: 24 }}>{data.openMaintenanceCount}</span>}
          />
        </Col>
        <Col xs={12} lg={6}>
          <StatCard
            to="/contracts"
            title="HĐ hết hạn trong 30 ngày"
            value={<span style={{ fontSize: 24 }}>{data.expiringContractsCount}</span>}
          />
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} lg={14}>
          <Card title="Hóa đơn quá hạn" extra={<Link to="/invoices">Xem tất cả</Link>}>
            <List
              dataSource={data.overdueInvoices}
              locale={{ emptyText: <Empty description="Không có hóa đơn quá hạn" /> }}
              renderItem={(inv) => (
                <List.Item
                  style={{ cursor: 'pointer' }}
                  onClick={() => navigate(`/invoices/${inv.id}`)}
                  extra={
                    <div style={{ textAlign: 'right' }}>
                      <b style={{ color: '#cf1322' }}>{formatVND(inv.remaining)}</b>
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
          <Card title="Sự cố mới" extra={<Link to="/maintenance">Xem tất cả</Link>}>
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
    </>
  );
}
