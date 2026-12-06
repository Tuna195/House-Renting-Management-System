import { AlertOutlined, FileDoneOutlined, FileTextOutlined, HomeOutlined, RightOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Col, Empty, Flex, Row, Skeleton, Space, Typography } from 'antd';
import { Link } from 'react-router-dom';
import { getErrorMessage } from '../api/client';
import { portalApi } from '../api/portal';
import { InvoiceStatusTag } from '../components/InvoiceStatusTag';
import { useAuth } from '../features/auth/AuthContext';
import { formatInvoiceDueDate, isInvoiceOverdue } from '../features/invoices/invoiceDates';
import { formatPeriod, formatVND } from '../utils/format';

export default function TenantHomePage() {
  const { user } = useAuth();

  const meQuery = useQuery({
    queryKey: ['portal', 'me'],
    queryFn: portalApi.getMe,
  });

  const invoicesQuery = useQuery({
    queryKey: ['portal', 'invoices'],
    queryFn: portalApi.listInvoices,
  });

  const contract = meQuery.data?.contract ?? null;
  const latestInvoice = invoicesQuery.data?.[0] ?? null;
  const latestOverdue = latestInvoice ? isInvoiceOverdue(latestInvoice.dueDate) : false;
  const latestUnpaid = latestInvoice ? latestInvoice.status === 'UNPAID' || latestInvoice.status === 'PARTIAL' : false;
  const latestAmount = latestInvoice
    ? latestInvoice.status === 'PARTIAL'
      ? Math.max(0, latestInvoice.totalAmount - latestInvoice.paidAmount)
      : latestInvoice.totalAmount
    : 0;

  return (
    <Flex vertical gap="middle" style={{ maxWidth: 800, margin: '0 auto', paddingBottom: 24, minWidth: 0 }}>
      <Card
        style={{
          background: 'linear-gradient(135deg, #0f172a 0%, #1d4ed8 100%)',
          border: 'none',
          borderRadius: 16,
        }}
        styles={{ body: { padding: 18 } }}
      >
        <Typography.Title level={4} style={{ color: '#ffffff', margin: 0 }}>
          Xin chào, {meQuery.data?.user.fullName ?? user?.fullName}
        </Typography.Title>
        <Typography.Text style={{ color: '#dbeafe', fontSize: 13 }}>
          Theo dõi phòng thuê, hóa đơn hàng tháng và gửi báo cáo sự cố nhanh chóng
        </Typography.Text>
      </Card>

      {/* Thẻ phòng đang thuê */}
      <Card
        title={
          <Space>
            <HomeOutlined />
            <span>Phòng đang thuê</span>
          </Space>
        }
        extra={
          contract && (
            <Link to="/portal/contract">
              <Button type="link" size="small" style={{ padding: 0 }}>
                Chi tiết hợp đồng
              </Button>
            </Link>
          )
        }
        styles={{ body: { padding: 16 } }}
      >
        {meQuery.isPending && <Skeleton active paragraph={{ rows: 2 }} />}
        {meQuery.isError && <Alert type="error" showIcon message={getErrorMessage(meQuery.error)} />}
        {!meQuery.isPending && !meQuery.isError && !contract && (
          <Empty description="Bạn chưa được gán vào hợp đồng thuê đang hiệu lực" />
        )}
        {contract && (
          <Flex vertical gap={6}>
            <Typography.Title level={5} style={{ margin: 0 }}>
              Phòng {contract.room.name} · {contract.room.building.name}
            </Typography.Title>
            <Typography.Text type="secondary">{contract.room.building.address}</Typography.Text>
            <Typography.Text>
              Tiền phòng: <strong>{formatVND(contract.rentPrice)}/tháng</strong>
            </Typography.Text>
          </Flex>
        )}
      </Card>

      {/* Thẻ hóa đơn gần nhất */}
      <Card
        title={
          <Space>
            <FileTextOutlined />
            <span>Hóa đơn gần nhất</span>
          </Space>
        }
        extra={
          <Link to="/portal/invoices">
            <Button type="link" size="small" style={{ padding: 0 }}>
              Xem tất cả
            </Button>
          </Link>
        }
        styles={{ body: { padding: 16 } }}
      >
        {invoicesQuery.isPending && <Skeleton active paragraph={{ rows: 2 }} />}
        {invoicesQuery.isError && <Alert type="error" showIcon message={getErrorMessage(invoicesQuery.error)} />}
        {!invoicesQuery.isPending && !invoicesQuery.isError && !latestInvoice && (
          <Empty description="Chưa có hóa đơn nào được phát hành" />
        )}
        {latestInvoice && (
          <Flex vertical gap={12}>
            <Flex justify="space-between" align="flex-start" wrap="wrap" gap={8}>
              <div>
                <Typography.Text strong style={{ fontSize: 16 }}>
                  {formatPeriod(latestInvoice.period)}
                </Typography.Text>
                <div>
                  <Typography.Text type={latestOverdue && latestUnpaid ? 'danger' : 'secondary'} style={{ fontSize: 13 }}>
                    Hạn đóng: {formatInvoiceDueDate(latestInvoice.dueDate)}
                  </Typography.Text>
                </div>
              </div>
              <InvoiceStatusTag status={latestInvoice.status} overdue={latestOverdue} />
            </Flex>

            <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
              <div>
                <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
                  {latestInvoice.status === 'PARTIAL' ? 'Còn phải đóng' : 'Số tiền'}
                </Typography.Text>
                <Typography.Title level={3} style={{ margin: 0, color: latestUnpaid ? '#cf1322' : '#1f2937' }}>
                  {formatVND(latestAmount)}
                </Typography.Title>
              </div>
              <Link to={`/portal/invoices/${latestInvoice.id}`}>
                <Button type={latestUnpaid ? 'primary' : 'default'} icon={<RightOutlined />} iconPlacement="end">
                  Xem chi tiết
                </Button>
              </Link>
            </Flex>
          </Flex>
        )}
      </Card>

      {/* Lối tắt nhanh */}
      <Card title="Lối tắt nhanh" styles={{ body: { padding: 12 } }}>
        <Row gutter={[10, 10]}>
          <Col xs={24} sm={8}>
            <Link to="/portal/maintenance">
              <Button block size="large" icon={<AlertOutlined />}>
                Báo sự cố
              </Button>
            </Link>
          </Col>
          <Col xs={12} sm={8}>
            <Link to="/portal/invoices">
              <Button block size="large" icon={<FileTextOutlined />}>
                Hóa đơn
              </Button>
            </Link>
          </Col>
          <Col xs={12} sm={8}>
            <Link to="/portal/contract">
              <Button block size="large" icon={<FileDoneOutlined />}>
                Hợp đồng
              </Button>
            </Link>
          </Col>
        </Row>
      </Card>
    </Flex>
  );
}
