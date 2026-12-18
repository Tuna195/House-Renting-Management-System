import { ArrowLeftOutlined, PrinterOutlined, QrcodeOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Descriptions, Flex, List, Skeleton, Space, Typography } from 'antd';
import { Link, useParams } from 'react-router-dom';
import { getErrorMessage } from '../../api/client';
import { portalApi } from '../../api/portal';
import { IntegrityAlert } from '../../components/IntegrityAlert';
import { InvoiceItemsTable } from '../../components/InvoiceItemsTable';
import { InvoicePrintView, useInvoicePrint } from '../../components/InvoicePrintView';
import { InvoiceStatusTag } from '../../components/InvoiceStatusTag';
import { formatDate, formatPeriod, formatVND } from '../../utils/format';
import { formatInvoiceDate, isInvoiceOverdue } from '../invoices/invoiceDates';

const PAYMENT_METHOD_LABEL: Record<'CASH' | 'BANK_TRANSFER' | 'VIETQR', string> = {
  CASH: 'Tiền mặt',
  BANK_TRANSFER: 'Chuyển khoản',
  VIETQR: 'VietQR',
};

export default function PortalInvoiceDetailPage() {
  const { id = '' } = useParams();
  const invoiceId = Number(id);
  const validId = /^[1-9]\d{0,9}$/.test(id) && invoiceId <= 2_147_483_647;
  const { printing, handlePrint } = useInvoicePrint();

  const { data, isPending, isError, error } = useQuery({
    queryKey: ['portal', 'invoices', 'detail', invoiceId],
    queryFn: () => portalApi.getInvoice(invoiceId),
    enabled: validId,
  });

  const overdue = data ? isInvoiceOverdue(data.dueDate) : false;
  const remaining = data ? Math.max(0, data.totalAmount - data.paidAmount) : 0;
  const isUnpaid = data ? data.status === 'UNPAID' || data.status === 'PARTIAL' : false;

  return (
    <>
      <Flex
        vertical
        gap="middle"
        className="no-print"
        style={{ maxWidth: 800, margin: '0 auto', paddingBottom: 24, minWidth: 0 }}
      >
        <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
          <Link to="/portal/invoices">
            <Button type="link" icon={<ArrowLeftOutlined />} style={{ paddingLeft: 0 }}>
              Quay về danh sách hóa đơn
            </Button>
          </Link>
          {data && (
            <Button icon={<PrinterOutlined />} onClick={handlePrint}>
              In / Lưu PDF
            </Button>
          )}
        </Flex>

      {!validId && <Alert type="error" showIcon message="Mã hóa đơn không hợp lệ" />}
      {validId && isPending && (
        <Card>
          <Skeleton active paragraph={{ rows: 6 }} />
        </Card>
      )}
      {isError && <Alert type="error" showIcon message={getErrorMessage(error)} />}

      {data && (
        <>
          <IntegrityAlert integrity={data.integrity} audience="TENANT" />
          <Card styles={{ body: { padding: 16 } }}>
            <Flex vertical gap={12}>
              <Flex justify="space-between" align="flex-start" wrap="wrap" gap={8}>
                <div>
                  <Typography.Title level={4} style={{ margin: 0 }}>
                    Hóa đơn {formatPeriod(data.period)}
                  </Typography.Title>
                  <Typography.Text type="secondary">
                    Phòng {data.room.name} · {data.building.name}
                  </Typography.Text>
                </div>
                <InvoiceStatusTag status={data.status} overdue={overdue} />
              </Flex>

              <Card
                size="small"
                style={{
                  background: isUnpaid ? '#fff7e6' : '#f6ffed',
                  borderColor: isUnpaid ? '#ffd591' : '#b7eb8f',
                }}
              >
                <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
                  <div>
                    <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
                      {isUnpaid ? 'Số tiền cần thanh toán' : 'Tổng tiền hóa đơn'}
                    </Typography.Text>
                    <Typography.Title level={3} style={{ margin: 0, color: isUnpaid ? '#d4380d' : '#389e0d' }}>
                      {formatVND(isUnpaid ? remaining : data.totalAmount)}
                    </Typography.Title>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
                      Hạn đóng
                    </Typography.Text>
                    <Typography.Text strong type={overdue && isUnpaid ? 'danger' : undefined}>
                      {formatInvoiceDate(data.dueDate)}
                    </Typography.Text>
                  </div>
                </Flex>
              </Card>

              <Descriptions size="small" column={{ xs: 1, sm: 2 }}>
                <Descriptions.Item label="Địa chỉ">{data.building.address}</Descriptions.Item>
                <Descriptions.Item label="Phiên bản">Lần {data.revision}</Descriptions.Item>
                <Descriptions.Item label="Mã thanh toán">
                  <Typography.Text code copyable>
                    {data.paymentCode}
                  </Typography.Text>
                </Descriptions.Item>
                <Descriptions.Item label="Tổng tiền">{formatVND(data.totalAmount)}</Descriptions.Item>
                <Descriptions.Item label="Đã thanh toán">{formatVND(data.paidAmount)}</Descriptions.Item>
                {data.note && <Descriptions.Item label="Ghi chú">{data.note}</Descriptions.Item>}
              </Descriptions>
            </Flex>
          </Card>

          <Card title="Chi tiết các khoản" styles={{ body: { padding: 12 } }}>
            <InvoiceItemsTable items={data.items} totalAmount={data.totalAmount} compact />
          </Card>

          {/* Khung chừa chỗ cho mã VietQR sẽ tích hợp ở Tuần 8 */}
          <Card
            title={
              <Space>
                <QrcodeOutlined />
                <span>Thanh toán chuyển khoản VietQR</span>
              </Space>
            }
            styles={{ body: { padding: 16 } }}
          >
            {data.status === 'PAID' ? (
              <Alert type="success" showIcon message="Hóa đơn này đã được thanh toán đủ." />
            ) : data.status === 'CANCELLED' ? (
              <Alert type="info" showIcon message="Hóa đơn này đã bị hủy." />
            ) : (
              <Flex
                vertical
                align="center"
                gap={8}
                style={{
                  padding: '20px 12px',
                  border: '1px dashed #d9d9d9',
                  borderRadius: 12,
                  background: '#fafafa',
                  textAlign: 'center',
                }}
              >
                <QrcodeOutlined style={{ fontSize: 40, color: '#8c8c8c' }} />
                <Typography.Text strong>Khu vực hiển thị mã VietQR (đang tích hợp)</Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                  Nội dung chuyển khoản dự kiến: <Typography.Text code>{data.paymentCode}</Typography.Text> · Số tiền:{' '}
                  <strong>{formatVND(remaining)}</strong>
                </Typography.Text>
              </Flex>
            )}
          </Card>

          {data.payments.length > 0 && (
            <Card title="Lịch sử thanh toán" styles={{ body: { padding: 16 } }}>
              <List
                size="small"
                dataSource={data.payments}
                renderItem={(payment) => (
                  <List.Item>
                    <Flex justify="space-between" style={{ width: '100%' }} gap={8}>
                      <div>
                        <Typography.Text strong>{PAYMENT_METHOD_LABEL[payment.method]}</Typography.Text>
                        <div>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {formatDate(payment.paidAt)}
                            {payment.note ? ` · ${payment.note}` : ''}
                          </Typography.Text>
                        </div>
                      </div>
                      <Typography.Text strong style={{ color: '#389e0d' }}>
                        +{formatVND(payment.amount)}
                      </Typography.Text>
                    </Flex>
                  </List.Item>
                )}
              />
            </Card>
          )}
        </>
      )}
      </Flex>
      {data && <InvoicePrintView invoice={data} printing={printing} />}
    </>
  );
}
