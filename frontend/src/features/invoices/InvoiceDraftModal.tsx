import { DeleteOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button, DatePicker, Flex, Form, Input, InputNumber, Modal, Select, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect } from 'react';
import { ITEM_LABELS } from '../../components/InvoiceItemsTable';
import type { InvoiceDetail, InvoiceItemRow, UpdateDraftInvoiceInput } from '../../types';
import { formatVND, moneyFormatter, moneyParser } from '../../utils/format';
import { invoiceDueDateKey, toInvoiceDueDate } from './invoiceDates';

// Khoản có sẵn chỉ được xem/xóa; khoản mới nhập số tiền dương, giảm trừ tự đổi dấu khi lưu.
type Row = Partial<InvoiceItemRow> & { money?: number };
interface Values {
  items: Row[];
  dueDate: Dayjs;
  note?: string | null;
}

function rowAmount(row: Row | undefined) {
  if (!row) return 0;
  if (row.id !== undefined) return row.amount ?? 0;
  return (row.type === 'DISCOUNT' ? -1 : 1) * (row.money ?? 0);
}

interface Props {
  open: boolean;
  invoice: InvoiceDetail;
  submitting: boolean;
  onCancel: () => void;
  onSubmit: (values: UpdateDraftInvoiceInput) => void;
}

export function InvoiceDraftModal({ open, invoice, submitting, onCancel, onSubmit }: Props) {
  const [form] = Form.useForm<Values>();
  // preserve: lấy cả số tiền của khoản có sẵn (không gắn Form.Item) để tính tổng.
  const rows: Row[] = Form.useWatch('items', { form, preserve: true }) ?? [];
  const total = rows.reduce((sum, row) => sum + rowAmount(row), 0);

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue({ items: invoice.items, dueDate: dayjs(invoiceDueDateKey(invoice.dueDate)), note: invoice.note });
  }, [open, invoice, form]);

  function submit() {
    // getFieldsValue(true) giữ cả các trường của khoản có sẵn không gắn Form.Item.
    const values = form.getFieldsValue(true) as Values;
    onSubmit({
      items: values.items.map((row) => {
        const amount = rowAmount(row);
        return row.id !== undefined
          ? { type: row.type!, description: row.description!, quantity: row.quantity!, unitPrice: row.unitPrice!, amount }
          : { type: row.type!, description: row.description!.trim(), quantity: 1, unitPrice: amount, amount };
      }),
      dueDate: toInvoiceDueDate(values.dueDate.format('YYYY-MM-DD')),
      note: values.note?.trim() || null,
    });
  }

  return (
    <Modal
      open={open}
      title="Chỉnh sửa hóa đơn nháp"
      okText="Lưu thay đổi"
      cancelText="Đóng"
      okButtonProps={{ disabled: total < 0 || rows.length === 0 }}
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={() => form.submit()}
      width={640}
      forceRender
    >
      <Form form={form} layout="vertical" requiredMark="optional" onFinish={submit}>
        <Typography.Text strong>Các khoản</Typography.Text>
        <Form.List name="items">
          {(fields, { add, remove }) => (
            <Flex vertical gap={8} style={{ margin: '8px 0 16px' }}>
              {fields.map(({ key, name }) => {
                const row = form.getFieldValue(['items', name]) as Row | undefined;
                const removeButton = (
                  <Button type="text" danger icon={<DeleteOutlined />} onClick={() => remove(name)}
                    aria-label={`Xóa khoản ${row?.description || 'mới'}`} />
                );
                if (row?.id !== undefined) {
                  return (
                    <Flex key={key} align="center" gap={8}>
                      <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                        <Typography.Text strong>{ITEM_LABELS[row.type!]}</Typography.Text>
                        <div>{row.description}</div>
                      </div>
                      <Typography.Text>{formatVND(row.amount ?? 0)}</Typography.Text>
                      {removeButton}
                    </Flex>
                  );
                }
                // Khoản mới: nhóm có tiêu đề + nhãn từng ô để vẫn rõ nghĩa khi xuống dòng trên mobile.
                return (
                  <div key={key} role="group" aria-label="Khoản mới" className="draft-item-new">
                    <Flex justify="space-between" align="center">
                      <Typography.Text strong>Khoản mới</Typography.Text>
                      {removeButton}
                    </Flex>
                    <Flex gap={8} wrap align="start">
                      <Form.Item name={[name, 'type']} label="Loại khoản" required style={{ marginBottom: 0, width: 130 }}>
                        <Select aria-label="Loại khoản" options={[
                          { value: 'OTHER', label: ITEM_LABELS.OTHER },
                          { value: 'DISCOUNT', label: ITEM_LABELS.DISCOUNT },
                        ]} />
                      </Form.Item>
                      <Form.Item name={[name, 'description']} label="Mô tả" style={{ marginBottom: 0, flex: 1, minWidth: 160 }}
                        rules={[{ required: true, whitespace: true, message: 'Nhập mô tả' }]}>
                        <Input aria-label="Mô tả khoản" maxLength={255} placeholder="VD: Sửa vòi nước" />
                      </Form.Item>
                      <Form.Item name={[name, 'money']} label="Số tiền" style={{ marginBottom: 0, width: 150 }}
                        rules={[{ required: true, message: 'Nhập số tiền' }]}>
                        <InputNumber aria-label="Số tiền khoản" placeholder="Số tiền (đ)" min={1} precision={0} style={{ width: '100%' }}
                          formatter={moneyFormatter} parser={moneyParser} />
                      </Form.Item>
                    </Flex>
                  </div>
                );
              })}
              <Flex gap={8} wrap>
                <Button icon={<PlusOutlined />} onClick={() => add({ type: 'OTHER', description: '' })}>Thêm khoản phát sinh</Button>
                <Button icon={<MinusOutlined />} onClick={() => add({ type: 'DISCOUNT', description: '' })}>Thêm giảm trừ</Button>
              </Flex>
            </Flex>
          )}
        </Form.List>
        <Flex justify="space-between" style={{ marginBottom: 16 }}>
          <Typography.Text strong>Tổng tiền dự kiến</Typography.Text>
          <Typography.Text strong type={total < 0 ? 'danger' : undefined}>{formatVND(total)}</Typography.Text>
        </Flex>
        {total < 0 && <Alert type="error" showIcon style={{ marginBottom: 16 }} title="Tổng tiền không được âm. Giảm bớt khoản giảm trừ." />}
        {rows.length === 0 && <Alert type="warning" showIcon style={{ marginBottom: 16 }} title="Hóa đơn cần ít nhất một khoản." />}
        <Form.Item name="dueDate" label="Hạn đóng" rules={[{ required: true, message: 'Chọn hạn đóng' }]}>
          <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="note" label="Ghi chú">
          <Input.TextArea rows={2} maxLength={500} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
