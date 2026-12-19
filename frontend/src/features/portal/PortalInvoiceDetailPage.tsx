import { ArrowLeftOutlined, PrinterOutlined } from '@ant-design/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, DatePicker, Descriptions, Flex, Form, Input, InputNumber, List, Modal, Skeleton, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getErrorMessage } from '../../api/client';
import { portalApi } from '../../api/portal';
import { CachedInvoiceAlert, usePortalInvoiceDetail } from './offlineInvoices';
import { useOnline } from '../../pwa/PwaStatus';
import { IntegrityAlert } from '../../components/IntegrityAlert';
import { InvoiceItemsTable } from '../../components/InvoiceItemsTable';
import { InvoicePrintView, useInvoicePrint } from '../../components/InvoicePrintView';
import { InvoiceQrCard } from '../../components/InvoiceQrCard';
import { InvoiceStatusTag } from '../../components/InvoiceStatusTag';
import { formatDate, formatPeriod, formatVND, moneyFormatter, moneyParser } from '../../utils/format';
import { formatInvoiceDate, isInvoiceOverdue } from '../invoices/invoiceDates';

const PAYMENT_METHOD_LABEL: Record<'CASH' | 'BANK_TRANSFER' | 'VIETQR', string> = {
  CASH: 'Tiền mặt',
  BANK_TRANSFER: 'Chuyển khoản',
  VIETQR: 'VietQR',
};

const dateTimeFormat = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

interface TransferReportValues {
  amount: number;
  transferredAt: Dayjs;
  note?: string;
}

export default function PortalInvoiceDetailPage() {
  const { id = '' } = useParams();
  const invoiceId = Number(id);
  const validId = /^[1-9]\d{0,9}$/.test(id) && invoiceId <= 2_147_483_647;
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { printing, handlePrint } = useInvoicePrint();
  const [reportOpen, setReportOpen] = useState(false);
  const [reportForm] = Form.useForm<TransferReportValues>();

  const { data: result, isPending, isError, error } = usePortalInvoiceDetail(validId ? invoiceId : undefined);
  const data = result?.value;
  const online = useOnline();

  const reportMutation = useMutation({
    mutationFn: (values: TransferReportValues) => portalApi.reportTransfer(invoiceId, {
      amount: values.amount,
      transferredAt: values.transferredAt.toISOString(),
      note: values.note?.trim() || undefined,
    }),
    onSuccess: async () => {
      setReportOpen(false);
      message.success('Đã gửi báo chuyển khoản. Chủ nhà sẽ kiểm tra và xác nhận.');
      await queryClient.invalidateQueries({ queryKey: ['portal', 'invoices'] });
    },
    onError: (mutationError) => {
      message.error(getErrorMessage(mutationError));
    },
  });

  const overdue = data ? isInvoiceOverdue(data.dueDate) : false;
  const remaining = data ? Math.max(0, data.totalAmount - data.paidAmount) : 0;
  const overpaid = data ? Math.max(0, data.paidAmount - data.totalAmount) : 0;
  const isUnpaid = data ? data.status === 'UNPAID' || data.status === 'PARTIAL' : false;
  const isTampered = data?.integrity?.status === 'TAMPERED' || data?.qrUnavailableReason === 'INTEGRITY_TAMPERED';

  function openReportModal() {
    reportForm.resetFields();
    reportForm.setFieldsValue({ amount: remaining > 0 ? remaining : undefined, transferredAt: dayjs() });
    setReportOpen(true);
  }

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
      <CachedInvoiceAlert savedAt={result?.savedAt} />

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

              {overpaid > 0 && (
                <Alert
                  type="info"
                  showIcon
                  title={`Đã trả dư ${formatVND(overpaid)}`}
                  description="Vui lòng liên hệ chủ nhà để được hoàn lại khoản tiền thừa."
                />
              )}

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

          {!result?.savedAt && online && <InvoiceQrCard
            status={data.status}
            totalAmount={data.totalAmount}
            paidAmount={data.paidAmount}
            paymentCode={data.paymentCode}
            qr={data.qr}
            qrUnavailableReason={data.qrUnavailableReason}
            integrity={data.integrity}
            audience="TENANT"
            actions={isUnpaid && !isTampered ? (
              <Button type="primary" onClick={openReportModal}>
                Tôi đã chuyển khoản
              </Button>
            ) : undefined}
          />}

          {data.transferReports && data.transferReports.length > 0 && (
            <Card title="Báo chuyển khoản đã gửi (chờ chủ nhà xác nhận)" styles={{ body: { padding: 16 } }}>
              <List
                size="small"
                dataSource={data.transferReports}
                renderItem={(report) => (
                  <List.Item>
                    <Flex justify="space-between" style={{ width: '100%' }} gap={8}>
                      <div>
                        <Typography.Text strong>{dateTimeFormat.format(new Date(report.transferredAt))}</Typography.Text>
                        {report.note && (
                          <div>
                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>{report.note}</Typography.Text>
                          </div>
                        )}
                      </div>
                      <Typography.Text strong>{formatVND(report.amount)}</Typography.Text>
                    </Flex>
                  </List.Item>
                )}
              />
            </Card>
          )}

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
      {reportOpen && !result?.savedAt && online && (
        <Modal
          open={reportOpen}
          title="Báo đã chuyển khoản"
          okText="Gửi báo cáo"
          cancelText="Đóng"
          confirmLoading={reportMutation.isPending}
          onCancel={() => setReportOpen(false)}
          onOk={() => reportForm.submit()}
        >
          <Typography.Paragraph type="secondary">
            Gửi thông tin để chủ nhà kiểm tra sao kê nếu khoản chuyển chưa được ghi nhận.
          </Typography.Paragraph>
          <Form
            form={reportForm}
            layout="vertical"
            requiredMark="optional"
            onFinish={(values) => reportMutation.mutate(values)}
          >
            <Form.Item name="amount" label="Số tiền đã chuyển (đ)" rules={[{ required: true, message: 'Nhập số tiền' }]}>
              <InputNumber min={1} precision={0} style={{ width: '100%' }} formatter={moneyFormatter} parser={moneyParser} />
            </Form.Item>
            <Form.Item
              name="transferredAt"
              label="Thời điểm chuyển khoản"
              rules={[{ required: true, message: 'Chọn thời điểm chuyển khoản' }]}
            >
              <DatePicker
                showTime={{ format: 'HH:mm' }}
                format="DD/MM/YYYY HH:mm"
                style={{ width: '100%' }}
                disabledDate={(day) => day.isAfter(dayjs(), 'day')}
              />
            </Form.Item>
            <Form.Item name="note" label="Ghi chú">
              <Input maxLength={500} placeholder="VD: Chuyển từ Vietcombank" />
            </Form.Item>
          </Form>
        </Modal>
      )}
      {data && <InvoicePrintView invoice={data} printing={printing} />}
    </>
  );
}
