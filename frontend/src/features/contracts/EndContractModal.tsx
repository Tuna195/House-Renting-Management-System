import { Alert, DatePicker, Form, Input, InputNumber, Modal } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect } from 'react';
import type { ContractEndInput } from '../../types';

const MAX_DB_INT = 2_147_483_647;

interface EndContractTarget {
  id: number;
  roomName: string;
  startDate: string;
  moveInElectric?: number | null;
  moveInWater?: number | null;
}

interface Props {
  contract: EndContractTarget | null;
  submitting: boolean;
  onCancel: () => void;
  onSubmit: (id: number, values: ContractEndInput) => void;
}

interface FormValues {
  endDate: Dayjs;
  moveOutElectric?: number | null;
  moveOutWater?: number | null;
  reason?: string;
}

/** Kết thúc hợp đồng (trả phòng): chọn ngày trả thực tế và ghi chỉ số điện nước lúc bàn giao. */
export function EndContractModal({ contract, submitting, onCancel, onSubmit }: Props) {
  const [form] = Form.useForm<FormValues>();

  useEffect(() => {
    if (contract) form.setFieldsValue({ endDate: dayjs(), moveOutElectric: null, moveOutWater: null, reason: '' });
  }, [contract, form]);

  const minIndex = (value: number | null | undefined) => (value === null || value === undefined ? 0 : value);

  return (
    <Modal
      open={contract !== null}
      title={contract ? `Kết thúc hợp đồng phòng ${contract.roomName}` : 'Kết thúc hợp đồng'}
      okText="Kết thúc hợp đồng"
      cancelText="Hủy"
      okButtonProps={{ danger: true }}
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={() => form.submit()}
      destroyOnHidden
      forceRender
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        title="Trả phòng giữa tháng"
        description="Tiền phòng tháng cuối tính theo số ngày ở thực tế (tính cả ngày trả phòng). Ghi chỉ số điện nước lúc bàn giao để hóa đơn tháng cuối chỉ tính phần khách đã dùng; nếu bỏ trống, hệ thống dùng chỉ số cuối tháng."
      />
      <Form
        form={form}
        name="end-contract"
        layout="vertical"
        onFinish={(values) => contract && onSubmit(contract.id, {
          endDate: values.endDate.format('YYYY-MM-DD'),
          moveOutElectric: values.moveOutElectric ?? null,
          moveOutWater: values.moveOutWater ?? null,
          reason: values.reason?.trim() || undefined,
        })}
      >
        <Form.Item
          name="endDate"
          label="Ngày trả phòng"
          rules={[
            { required: true, message: 'Vui lòng chọn ngày trả phòng' },
            {
              validator: (_, value: Dayjs | undefined) => (value && contract && value.isBefore(dayjs(contract.startDate), 'day')
                ? Promise.reject(new Error('Ngày trả phòng phải từ ngày bắt đầu hợp đồng trở đi'))
                : Promise.resolve()),
            },
          ]}
        >
          <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }}
            disabledDate={(date) => Boolean(contract && date.isBefore(dayjs(contract.startDate), 'day'))} />
        </Form.Item>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Form.Item name="moveOutElectric" label="Chỉ số điện lúc trả phòng" style={{ flex: '1 1 180px' }}
            rules={[{ type: 'number', min: minIndex(contract?.moveInElectric), message: `Không nhỏ hơn chỉ số lúc nhận phòng (${minIndex(contract?.moveInElectric)})` }]}>
            <InputNumber min={0} max={MAX_DB_INT} precision={0} style={{ width: '100%' }} placeholder="kWh" />
          </Form.Item>
          <Form.Item name="moveOutWater" label="Chỉ số nước lúc trả phòng" style={{ flex: '1 1 180px' }}
            rules={[{ type: 'number', min: minIndex(contract?.moveInWater), message: `Không nhỏ hơn chỉ số lúc nhận phòng (${minIndex(contract?.moveInWater)})` }]}>
            <InputNumber min={0} max={MAX_DB_INT} precision={0} style={{ width: '100%' }} placeholder="m³" />
          </Form.Item>
        </div>
        <Form.Item name="reason" label="Ghi chú" rules={[{ max: 500, message: 'Ghi chú tối đa 500 ký tự' }]}>
          <Input.TextArea rows={2} maxLength={500} placeholder="VD: Khách chuyển chỗ ở, đã bàn giao chìa khóa" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
