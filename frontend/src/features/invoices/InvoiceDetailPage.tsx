import { ArrowLeftOutlined, PrinterOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Descriptions, Flex, Modal, Skeleton, Statistic, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState, type KeyboardEvent } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { getErrorMessage } from '../../api/client';
import { invoicesApi } from '../../api/invoices';
import { InvoiceItemsTable } from '../../components/InvoiceItemsTable';
import { InvoicePrintView, useInvoicePrint } from '../../components/InvoicePrintView';
import { InvoiceQrCard } from '../../components/InvoiceQrCard';
import { InvoiceStatusTag } from '../../components/InvoiceStatusTag';
import { IntegrityAlert } from '../../components/IntegrityAlert';
import { PageHeading } from '../../components/PageHeading';
import type { InvoiceDetail } from '../../types';
import { billingSearch, readBillingSearch } from '../../utils/billingSearch';
import { formatPeriod, formatVND } from '../../utils/format';
import { InvoiceDraftModal } from './InvoiceDraftModal';
import { InvoicePaymentModal } from './InvoicePaymentModal';
import { formatInvoiceDate, isInvoiceOverdue } from './invoiceDates';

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
  { title: 'Số tiền', dataIndex: 'amount', align: 'right', width: 140, className: 'money-num', render: formatVND },
];

function keepDetailFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== 'Tab') return;
  const panel = event.currentTarget.querySelector('[role="dialog"]');
  const buttons = panel?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
  if (!buttons?.length) return;
  const first = buttons[0];
  const last = buttons[buttons.length - 1];
  // Giữ focus trong hộp thoại khi trình duyệt chuyển Tab từ nút cuối ra thanh địa chỉ.
  if (event.shiftKey ? event.target === first || event.target === panel : event.target === last) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

export default function InvoiceDetailPage() {
  const { id = '' } = useParams();
  return <InvoiceDetail key={id} id={id} />;
}

export function InvoiceDetail({ id, overlay }: {
  id: string;
  overlay?: { open: boolean; onClose: () => void; afterClose: () => void };
}) {
  const { message, modal } = App.useApp();
  const queryClient = useQueryClient();
  const { search } = useLocation();
  const invoiceId = Number(id);
  const validId = /^[1-9]\d{0,9}$/.test(id) && invoiceId <= 2_147_483_647;
  const [dialog, setDialog] = useState<'draft' | 'payment' | null>(() =>
    !overlay && new URLSearchParams(search).get('payment') === '1' ? 'payment' : null);
  const { printing, handlePrint } = useInvoicePrint();
  const { data, isPending, isError, error } = useQuery({
    queryKey: ['invoices', 'detail', invoiceId],
    queryFn: () => invoicesApi.get(invoiceId),
    enabled: validId,
  });

  const onSuccess = (text: string) => async () => {
    setDialog(null);
    message.success(text);
    // Phát hành khóa / hủy mở khóa chỉ số điện nước của kỳ: tải lại trang chỉ số.
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['invoices'] }),
      queryClient.invalidateQueries({ queryKey: ['meter-readings'] }),
    ]);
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
  const overpaid = data ? Math.max(0, data.paidAmount - data.totalAmount) : 0;
  const listScope = readBillingSearch(new URLSearchParams(search));
  const returnSearch = listScope.buildingId !== undefined && listScope.period ? search
    : data ? billingSearch({ buildingId: data.building.id, period: data.period }).toString() : '';
  const canCancel = data?.status === 'DRAFT' || (data?.status === 'UNPAID' && data.paidAmount === 0);
  const canRecord = data?.status === 'UNPAID' || data?.status === 'PARTIAL';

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
      content: 'Hóa đơn đã hủy sẽ không thu tiền và không thể khôi phục. Sau khi hủy, bạn có thể tạo hóa đơn phiên bản mới cho kỳ này.',
      okText: 'Hủy hóa đơn',
      okButtonProps: { danger: true },
      cancelText: 'Giữ lại',
      onOk: () => cancel.mutateAsync(),
    });
  }

  const title = data ? `Hóa đơn phòng ${data.room.name}` : 'Chi tiết hóa đơn';
  const actions = (canCancel || canRecord) && (
    <Flex gap={8} wrap role="toolbar" aria-label="Thao tác hóa đơn">
      {data?.status === 'DRAFT' && (
        <>
          <Button type="primary" loading={issue.isPending} onClick={confirmIssue}>Phát hành hóa đơn</Button>
          <Button onClick={() => setDialog('draft')}>Chỉnh sửa nháp</Button>
        </>
      )}
      {canRecord && (
        <Button type="primary" onClick={() => setDialog('payment')}>Ghi nhận thanh toán</Button>
      )}
      {canCancel && <Button danger loading={cancel.isPending} onClick={confirmCancel}>Hủy hóa đơn</Button>}
    </Flex>
  );
  const details = (
    <>
      {!validId && <Alert type="error" title="Mã hóa đơn không hợp lệ" />}
      {validId && isPending && <Skeleton active />}
      {isError && <Alert type="error" title={getErrorMessage(error)} />}
      {data && (
        <>
          <IntegrityAlert integrity={data.integrity} audience="LANDLORD" />
          <Button icon={<PrinterOutlined />} onClick={handlePrint}>In / Lưu PDF</Button>
          <Descriptions size="small" column={{ xs: 1, sm: 2 }} style={{ marginBottom: 16 }}>
            <Descriptions.Item label="Tòa nhà">{data.building.name}</Descriptions.Item>
            <Descriptions.Item label="Phòng">{data.room.name}</Descriptions.Item>
            <Descriptions.Item label="Người đại diện">{data.primaryTenant?.fullName ?? '—'}</Descriptions.Item>
            <Descriptions.Item label="Kỳ">{formatPeriod(data.period)}</Descriptions.Item>
            <Descriptions.Item label="Phiên bản">Lần {data.revision}</Descriptions.Item>
            <Descriptions.Item label="Hạn đóng">{formatInvoiceDate(data.dueDate)}</Descriptions.Item>
            <Descriptions.Item label="Mã thanh toán"><Typography.Text code copyable>{data.paymentCode}</Typography.Text></Descriptions.Item>
            <Descriptions.Item label="Trạng thái">
              <InvoiceStatusTag status={data.status} overdue={isInvoiceOverdue(data.dueDate)} />
            </Descriptions.Item>
            {data.note && <Descriptions.Item label="Ghi chú">{data.note}</Descriptions.Item>}
          </Descriptions>
          <div className="invoice-summary money-num">
            <Statistic title="Tổng tiền" value={formatVND(data.totalAmount)} />
            <Statistic title="Đã thanh toán" value={formatVND(data.paidAmount)} />
            <Statistic title="Còn lại" value={formatVND(remaining)}
              className={remaining > 0 ? 'invoice-summary-due' : 'invoice-summary-settled'} />
          </div>
          {overpaid > 0 && (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 16 }}
              title={`Đã trả dư ${formatVND(overpaid)}`}
              description="Vui lòng hoàn tiền thủ công cho khách thuê nếu chưa xử lý."
            />
          )}
          {data.transferReports && data.transferReports.length > 0 && (data.status === 'UNPAID' || data.status === 'PARTIAL') && (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 16 }}
              title={`Khách đã gửi ${data.transferReports.length} báo cáo chuyển khoản`}
              description={`Gần nhất: ${formatVND(data.transferReports[0].amount)} lúc ${paidAtFormat.format(new Date(data.transferReports[0].transferredAt))}${data.transferReports[0].note ? ` — ${data.transferReports[0].note}` : ''}. Vui lòng kiểm tra sao kê rồi bấm Ghi nhận thanh toán.`}
            />
          )}
          <Typography.Title level={3} className="form-section-title">Các khoản tính tiền</Typography.Title>
          <InvoiceItemsTable items={data.items} totalAmount={data.totalAmount} />
          {data.status !== 'DRAFT' && (
            <div style={{ marginTop: 16 }}>
              <InvoiceQrCard
                status={data.status}
                totalAmount={data.totalAmount}
                paidAmount={data.paidAmount}
                paymentCode={data.paymentCode}
                qr={data.qr}
                qrUnavailableReason={data.qrUnavailableReason}
                integrity={data.integrity}
                audience="LANDLORD"
              />
            </div>
          )}
          {data.status !== 'DRAFT' && (
            <>
              <Typography.Title level={3} className="form-section-title" style={{ marginTop: 24 }}>Lịch sử thanh toán</Typography.Title>
              <Table rowKey="id" size="small" tableLayout="fixed" pagination={false} columns={paymentColumns}
                dataSource={data.payments} locale={{ emptyText: 'Chưa có thanh toán nào' }} />
            </>
          )}
        </>
      )}
    </>
  );

  return (
    <>
      {overlay ? (
        <Modal open={overlay.open} onCancel={overlay.onClose} afterClose={overlay.afterClose}
          title={title} width={840} centered footer={null} mask={{ closable: false }}
          closable={{ 'aria-label': 'Đóng chi tiết hóa đơn' }}
          wrapProps={{ onKeyDown: keepDetailFocus }}
          styles={{ body: { maxHeight: 'min(72dvh, 740px)', overflowY: 'auto' } }}>
          <Flex vertical gap="middle">{actions}<div>{details}</div></Flex>
        </Modal>
      ) : (
        <Flex vertical gap="middle" style={{ minWidth: 0 }}>
          <div>
            <Link className="page-action-link" to={{ pathname: '/invoices', search: returnSearch }}><ArrowLeftOutlined /> Danh sách hóa đơn</Link>
          </div>
          <PageHeading title={title}
            description={data ? `${data.building.name} · ${formatPeriod(data.period)}` : 'Xem các khoản, thanh toán và thao tác với hóa đơn.'}>
            {actions}
          </PageHeading>
          <Card title={<h2>Thông tin hóa đơn</h2>}>{details}</Card>
        </Flex>
      )}
      {/* Chỉ mount hộp thoại con khi đang mở: bản forceRender ẩn vẫn đứng đầu ngăn xếp portal và nuốt phím Esc của chi tiết. */}
      {data?.status === 'DRAFT' && dialog === 'draft' && (
        <InvoiceDraftModal open={dialog === 'draft'} invoice={data} submitting={updateDraft.isPending}
          onCancel={() => setDialog(null)} onSubmit={(input) => updateDraft.mutate(input)} />
      )}
      {canRecord && remaining > 0 && dialog === 'payment' && (
        <InvoicePaymentModal open={dialog === 'payment'} remaining={remaining} submitting={recordPayment.isPending}
          onCancel={() => setDialog(null)} onSubmit={(input) => recordPayment.mutate(input)} />
      )}
      {data && <InvoicePrintView invoice={data} printing={printing} />}
    </>
  );
}
