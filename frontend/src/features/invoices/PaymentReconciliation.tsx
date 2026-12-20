import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, DatePicker, Form, Input, Modal, Select, Table } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { getErrorMessage } from '../../api/client';
import { invoicesApi, type UnmatchedTransfer } from '../../api/invoices';
import { formatVND } from '../../utils/format';

const reasons: Record<string, string> = {
  AMBIGUOUS_CODE: 'Có nhiều mã thanh toán',
  NO_PAYMENT_CODE: 'Thiếu mã thanh toán',
  INVOICE_NOT_FOUND: 'Không tìm thấy hóa đơn',
  BEFORE_ISSUE: 'Chuyển trước ngày phát hành',
  RECEIVER_OR_INVOICE_MISMATCH: 'Tài khoản hoặc trạng thái hóa đơn không khớp',
};
const dateTime = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short' });

export function PaymentReconciliation({ initialPeriod, onClose }: { initialPeriod: string; onClose: () => void }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [selected, setSelected] = useState<UnmatchedTransfer>();
  const [period, setPeriod] = useState(initialPeriod);
  const [form] = Form.useForm<{ invoiceId: number; note?: string }>();
  const events = useQuery({ queryKey: ['invoices', 'unmatched'], queryFn: invoicesApi.listUnmatched });
  const invoices = useQuery({
    queryKey: ['invoices', 'reconcile-options', period],
    queryFn: () => invoicesApi.exportList({ period, status: 'DUE' }),
    enabled: selected !== undefined,
  });
  const match = useMutation({
    mutationFn: (values: { invoiceId: number; note?: string }) => invoicesApi.matchTransfer(selected!.id, values),
    onSuccess: async () => {
      setSelected(undefined);
      message.success('Đã ghi nhận giao dịch vào hóa đơn');
      await client.invalidateQueries({ queryKey: ['invoices'] });
      await client.invalidateQueries({ queryKey: ['dashboard'] });
      await client.invalidateQueries({ queryKey: ['revenue'] });
    },
    onError: (error) => message.error(getErrorMessage(error)),
  });

  return (
    <>
      <Modal open title="Giao dịch chưa khớp" onCancel={onClose} footer={<Button onClick={onClose}>Đóng</Button>} width={800}>
        {events.isError ? (
          <Alert type="error" title={getErrorMessage(events.error)} action={<Button onClick={() => void events.refetch()}>Thử lại</Button>} />
        ) : (
          <Table rowKey="id" size="small" dataSource={events.data ?? []} loading={events.isPending}
            pagination={{ pageSize: 8, hideOnSinglePage: true }} scroll={{ x: 590 }}
            locale={{ emptyText: 'Không có giao dịch SePay cần đối soát' }}
            columns={[
              { title: 'Giao dịch', render: (_, event) => <>{event.externalId}<br />{dateTime.format(new Date(event.paidAt))}</> },
              { title: 'Số tiền', align: 'right', render: (_, event) => formatVND(event.amount) },
              { title: 'Lý do', render: (_, event) => <>{reasons[event.reason] ?? event.reason}{event.paymentCode && <><br />{event.paymentCode}</>}</> },
              { title: '', render: (_, event) => <Button onClick={() => {
                form.resetFields();
                setSelected(event);
              }}>Chọn hóa đơn</Button> },
            ]} />
        )}
      </Modal>
      {selected && <Modal open title={`Đối soát ${formatVND(selected.amount)}`}
        okText="Ghi nhận thanh toán" cancelText="Quay lại" confirmLoading={match.isPending}
        onOk={() => form.submit()} onCancel={() => setSelected(undefined)}>
        <Form form={form} layout="vertical" onFinish={(values) => match.mutate(values)}>
          <Form.Item label="Kỳ hóa đơn" htmlFor="reconciliation-period">
            <DatePicker id="reconciliation-period" picker="month" format="MM/YYYY" allowClear={false} value={dayjs(`${period}-01`)}
              onChange={(date) => {
                if (date) setPeriod(date.format('YYYY-MM'));
                form.setFieldValue('invoiceId', undefined);
              }} />
          </Form.Item>
          <Form.Item label="Hóa đơn cần thu" name="invoiceId" rules={[{ required: true, message: 'Chọn hóa đơn cần thanh toán' }]}>
            <Select showSearch={{ optionFilterProp: 'label' }} loading={invoices.isFetching}
              notFoundContent={invoices.isError ? 'Không tải được danh sách hóa đơn' : 'Không có hóa đơn cần thu'}
              options={invoices.data?.map((row) => ({
                value: row.id,
                label: `${row.buildingName ?? ''} · ${row.roomName} · ${row.paymentCode} · Còn ${formatVND(row.totalAmount - row.paidAmount)}`,
              }))} />
          </Form.Item>
          <Form.Item label="Ghi chú" name="note">
            <Input maxLength={500} placeholder="Nhập cách xử lý nếu giao dịch chuyển dư" />
          </Form.Item>
        </Form>
      </Modal>}
    </>
  );
}
