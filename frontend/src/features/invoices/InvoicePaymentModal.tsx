import { DatePicker, Form, Input, InputNumber, Modal, Radio } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect } from 'react';
import type { RecordPaymentInput } from '../../types';
import { formatVND, moneyFormatter, moneyParser } from '../../utils/format';

interface Values {
  amount: number;
  method: RecordPaymentInput['method'];
  paidAt: Dayjs;
  note?: string;
}

interface Props {
  open: boolean;
  remaining: number;
  submitting: boolean;
  onCancel: () => void;
  onSubmit: (values: RecordPaymentInput) => void;
}

export function InvoicePaymentModal({ open, remaining, submitting, onCancel, onSubmit }: Props) {
  const [form] = Form.useForm<Values>();

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue({ amount: remaining, method: 'CASH', paidAt: dayjs() });
  }, [open, remaining, form]);

  return (
    <Modal
      open={open}
      title="Ghi nhận thanh toán"
      okText="Ghi nhận"
      cancelText="Đóng"
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={() => form.submit()}
      forceRender
    >
      <Form
        form={form}
        layout="vertical"
        requiredMark="optional"
        onFinish={({ amount, method, paidAt, note }) => onSubmit({
          amount, method, paidAt: paidAt.toISOString(), note: note?.trim() || undefined,
        })}
      >
        <Form.Item name="amount" label="Số tiền (đ)" extra={`Còn phải thu ${formatVND(remaining)}`}
          rules={[{ required: true, message: 'Nhập số tiền' }]}>
          <InputNumber min={1} max={remaining} precision={0} style={{ width: '100%' }}
            formatter={moneyFormatter} parser={moneyParser} />
        </Form.Item>
        <Form.Item name="method" label="Phương thức">
          <Radio.Group optionType="button" options={[
            { value: 'CASH', label: 'Tiền mặt' },
            { value: 'BANK_TRANSFER', label: 'Chuyển khoản' },
          ]} />
        </Form.Item>
        <Form.Item name="paidAt" label="Ngày thanh toán" rules={[{ required: true, message: 'Chọn ngày thanh toán' }]}>
          <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} disabledDate={(day) => day.isAfter(dayjs(), 'day')} />
        </Form.Item>
        <Form.Item name="note" label="Ghi chú">
          <Input maxLength={500} placeholder="VD: Thu tại phòng" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
