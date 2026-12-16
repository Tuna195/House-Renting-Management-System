import { ArrowLeftOutlined, PrinterOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Descriptions, Flex, Skeleton, Statistic, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getErrorMessage } from '../../api/client';
import { invoicesApi } from '../../api/invoices';
import { InvoiceItemsTable } from '../../components/InvoiceItemsTable';
import { InvoicePrintView, useInvoicePrint } from '../../components/InvoicePrintView';
import { InvoiceStatusTag } from '../../components/InvoiceStatusTag';
import type { InvoiceDetail } from '../../types';
import { formatPeriod, formatVND } from '../../utils/format';
import { InvoiceDraftModal } from './InvoiceDraftModal';
import { InvoicePaymentModal } from './InvoicePaymentModal';
import { formatInvoiceDueDate, isInvoiceOverdue } from './invoiceDates';

type Payment = InvoiceDetail['payments'][number];

const METHOD_LABELS: Record<Payment['method'], string> = {
  CASH: 'Tiền mặt',
  BANK_TRANSFER: 'Chuyển khoản',
  VIETQR: 'VietQR',
};

const paidAtFormat = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

const paymentColumns: ColumnsType<Payment> = [
  {
    title: 'Thanh toán',
    render: (_, payment) => (
      <div style={{ overflowWrap: 'anywhere' }}>
        <Typography.Text strong>{METHOD_LABELS[payment.method]}</Typography.Text>
        <div><small>{paidAtFormat.format(new Date(payment.paidAt))}</small></div>
        {payment.note && <div>{payment.note}</div>}
      </div>
    ),
  },
  { title: 'Số tiền', dataIndex: 'amount', align: 'right', width: 140, render: formatVND },
];

export default function InvoiceDetailPage() {
  const { message, modal } = App.useApp();
  const queryClient = useQueryClient();
  const { id = '' } = useParams();
  const invoiceId = Number(id);
  const validId = /^[1-9]\d{0,9}$/.test(id) && invoiceId <= 2_147_483_647;
  const [dialog, setDialog] = useState<'draft' | 'payment' | null>(null);
  const { printing, handlePrint } = useInvoicePrint();
  const { data, isPending, isError, error } = useQuery({
    queryKey: ['invoices', 'detail', invoiceId],
    queryFn: () => invoicesApi.get(invoiceId),
    enabled: validId,
  });

  const onSuccess = (text: string) => async () => {
    setDialog(null);
    message.success(text);
    await queryClient.invalidateQueries({ queryKey: ['invoices'] });
  };
  const onError = (mutationError: unknown) => { message.error(getErrorMessage(mutationError)); };
  const issue = useMutation({ mutationFn: () => invoicesApi.issue(invoiceId), onSuccess: onSuccess('Đã phát hành hóa đơn'), onError });
  const cancel = useMutation({ mutationFn: () => invoicesApi.cancel(invoiceId), onSuccess: onSuccess('Đã hủy hóa đơn'), onError });
  const updateDraft = useMutation({
    mutationFn: (input: Parameters<typeof invoicesApi.updateDraft>[1]) => invoicesApi.updateDraft(invoiceId, input),
    onSuccess: onSuccess('Đã lưu hóa đơn nháp'),
    onError,
  });
  const recordPayment = useMutation({
    mutationFn: (input: Parameters<typeof invoicesApi.recordPayment>[1]) => invoicesApi.recordPayment(invoiceId, input),
    onSuccess: onSuccess('Đã ghi nhận thanh toán'),
    onError,
  });

  const remaining = data ? Math.max(0, data.totalAmount - data.paidAmount) : 0;
  const canCancel = data?.status === 'DRAFT' || (data?.status === 'UNPAID' && data.paidAmount === 0);

  function confirmIssue() {
    if (!data) return;
    modal.confirm({
      title: 'Phát hành hóa đơn?',
      content: `Khách thuê sẽ nhận thông báo hóa đơn ${formatVND(data.totalAmount)}. Sau khi phát hành không sửa được các khoản.`,
      okText: 'Phát hành',
      cancelText: 'Để sau',
      onOk: () => issue.mutateAsync(),
    });
  }

  function confirmCancel() {
    modal.confirm({
      title: 'Hủy hóa đơn này?',
      content: 'Hóa đơn đã hủy sẽ không thu tiền và không thể khôi phục.',
      okText: 'Hủy hóa đơn',
      okButtonProps: { danger: true },
      cancelText: 'Giữ lại',
      onOk: () => cancel.mutateAsync(),
    });
  }

  return (
    <>
      <Flex vertical gap="middle" className="no-print" style={{ minWidth: 0 }}>
        <Flex justify="space-between" align="center" gap={8} wrap>
          <Link className="page-action-link" to="/invoices"><ArrowLeftOutlined /> Danh sách hóa đơn</Link>
          {(canCancel || data?.status === 'PARTIAL') && (
            <Flex gap={8} wrap role="toolbar" aria-label="Thao tác hóa đơn">
              {data?.status === 'DRAFT' && (
                <>
                  <Button type="primary" loading={issue.isPending} onClick={confirmIssue}>Phát hành hóa đơn</Button>
                  <Button onClick={() => setDialog('draft')}>Chỉnh sửa nháp</Button>
                </>
              )}
              {(data?.status === 'UNPAID' || data?.status === 'PARTIAL') && (
                <Button type="primary" onClick={() => setDialog('payment')}>Ghi nhận thanh toán</Button>
              )}
              {canCancel && <Button danger loading={cancel.isPending} onClick={confirmCancel}>Hủy hóa đơn</Button>}
            </Flex>
          )}
        </Flex>
        <Card
          title={data ? `Hóa đơn phòng ${data.room.name}` : 'Chi tiết hóa đơn'}
          extra={
            data && (
              <Button icon={<PrinterOutlined />} onClick={handlePrint}>
                In / Lưu PDF
              </Button>
            )
          }
        >
          {!validId && <Alert type="error" message="Mã hóa đơn không hợp lệ" />}
          {validId && isPending && <Skeleton active />}
          {isError && <Alert type="error" message={getErrorMessage(error)} />}
          {data && (
            <>
              <Descriptions size="small" column={{ xs: 1, sm: 2 }} style={{ marginBottom: 16 }}>
                <Descriptions.Item label="Tòa nhà">{data.building.name}</Descriptions.Item>
                <Descriptions.Item label="Phòng">{data.room.name}</Descriptions.Item>
                <Descriptions.Item label="Người đại diện">{data.primaryTenant?.fullName ?? '—'}</Descriptions.Item>
                <Descriptions.Item label="Kỳ">{formatPeriod(data.period)}</Descriptions.Item>
                <Descriptions.Item label="Hạn đóng">{formatInvoiceDueDate(data.dueDate)}</Descriptions.Item>
                <Descriptions.Item label="Mã thanh toán">{data.paymentCode}</Descriptions.Item>
                <Descriptions.Item label="Trạng thái">
                  <InvoiceStatusTag status={data.status} overdue={isInvoiceOverdue(data.dueDate)} />
                </Descriptions.Item>
                {data.note && <Descriptions.Item label="Ghi chú">{data.note}</Descriptions.Item>}
              </Descriptions>
              <Flex gap="middle" wrap style={{ marginBottom: 16 }}>
                <Statistic title="Tổng tiền" value={formatVND(data.totalAmount)} />
                <Statistic title="Đã thanh toán" value={formatVND(data.paidAmount)} />
                <Statistic title="Còn lại" value={formatVND(remaining)} />
              </Flex>
              <Typography.Title level={5}>Các khoản tính tiền</Typography.Title>
              <InvoiceItemsTable items={data.items} totalAmount={data.totalAmount} />
              {data.status !== 'DRAFT' && (
                <>
                  <Typography.Title level={5} style={{ marginTop: 24 }}>Lịch sử thanh toán</Typography.Title>
                  <Table rowKey="id" size="small" tableLayout="fixed" pagination={false} columns={paymentColumns}
                    dataSource={data.payments} locale={{ emptyText: 'Chưa có thanh toán nào' }} />
                </>
              )}
            </>
          )}
        </Card>
        {data?.status === 'DRAFT' && (
          <InvoiceDraftModal open={dialog === 'draft'} invoice={data} submitting={updateDraft.isPending}
            onCancel={() => setDialog(null)} onSubmit={(input) => updateDraft.mutate(input)} />
        )}
        {data && remaining > 0 && (
          <InvoicePaymentModal open={dialog === 'payment'} remaining={remaining} submitting={recordPayment.isPending}
            onCancel={() => setDialog(null)} onSubmit={(input) => recordPayment.mutate(input)} />
        )}
      </Flex>
      {data && <InvoicePrintView invoice={data} printing={printing} />}
    </>
  );
}
