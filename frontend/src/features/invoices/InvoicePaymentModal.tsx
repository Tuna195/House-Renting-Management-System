import { DatePicker, Form, Input, InputNumber, Modal, Radio } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import type { RecordPaymentInput } from '../../types';
import { formatVND, moneyFormatter, moneyParser } from '../../utils/format';

const MAX_DB_INT = 2_147_483_647;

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
  const [method, setMethod] = useState<RecordPaymentInput['method']>('CASH');
  const [amount, setAmount] = useState<number | undefined>(remaining);
  const isVietQr = method === 'VIETQR';
  const isOverpaid = isVietQr && typeof amount === 'number' && amount > remaining;

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue({ amount: remaining, method: 'CASH', paidAt: dayjs() });
    setMethod('CASH');
    setAmount(remaining);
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
        onValuesChange={(_, allValues) => {
          setMethod(allValues.method ?? 'CASH');
          setAmount(allValues.amount);
        }}
        onFinish={({ amount: value, method: payMethod, paidAt, note }) => onSubmit({
          amount: value, method: payMethod, paidAt: paidAt.toISOString(), note: note?.trim() || undefined,
        })}
      >
        <Form.Item
          name="amount"
          label="Số tiền (đ)"
          dependencies={['method']}
          extra={isOverpaid
            ? `Còn phải thu ${formatVND(remaining)} — đang ghi nhận trả dư ${formatVND(amount - remaining)}`
            : `Còn phải thu ${formatVND(remaining)}`}
          rules={[
            { required: true, message: 'Nhập số tiền' },
            ({ getFieldValue }) => ({
              validator: async (_, value: number | undefined) => {
                if (value === undefined || value === null) return;
                if (getFieldValue('method') !== 'VIETQR' && value > remaining) {
                  throw new Error(`Số tiền vượt quá số còn phải thu (${formatVND(remaining)})`);
                }
              },
            }),
          ]}
        >
          <InputNumber
            min={1}
            max={MAX_DB_INT}
            precision={0}
            style={{ width: '100%' }}
            formatter={moneyFormatter}
            parser={moneyParser}
          />
        </Form.Item>
        <Form.Item name="method" label="Phương thức" rules={[{ required: true, message: 'Chọn phương thức thanh toán' }]}>
          <Radio.Group optionType="button" options={[
            { value: 'CASH', label: 'Tiền mặt' },
            { value: 'BANK_TRANSFER', label: 'Chuyển khoản' },
            { value: 'VIETQR', label: 'VietQR' },
          ]} />
        </Form.Item>
        <Form.Item name="paidAt" label="Ngày thanh toán" rules={[{ required: true, message: 'Chọn ngày thanh toán' }]}>
          <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} disabledDate={(day) => day.isAfter(dayjs(), 'day')} />
        </Form.Item>
        <Form.Item
          name="note"
          label="Ghi chú"
          dependencies={['amount', 'method']}
          rules={[
            ({ getFieldValue }) => ({
              validator: async (_, value: string | undefined) => {
                const currentMethod = getFieldValue('method');
                const currentAmount = getFieldValue('amount');
                if (currentMethod === 'VIETQR' && typeof currentAmount === 'number' && currentAmount > remaining && !value?.trim()) {
                  throw new Error('Vui lòng nhập ghi chú xử lý khoản tiền thừa');
                }
              },
            }),
          ]}
        >
          <Input
            maxLength={500}
            placeholder={isOverpaid ? 'VD: Dư 50.000đ, hoàn tiền mặt ngày...' : 'VD: Thu tại phòng'}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}
