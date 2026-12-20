import { Alert, Divider, Form, Input, InputNumber, Modal, Radio, Select, Space, Typography } from 'antd';
import { useEffect, useState } from 'react';
import bankBins from '../../data/bank-bins.json';
import type { Building, BuildingInput, WaterBillingType } from '../../types';
import { moneyFormatter, moneyParser } from '../../utils/format';

const BANK_BIN_SET = new Set(bankBins.map((bank) => bank.bin));
const BANK_OPTIONS = bankBins.map((bank) => ({
  value: bank.bin,
  label: `${bank.shortName} (${bank.code}) — ${bank.bin}`,
}));
const BANK_INCOMPLETE_MSG = 'Vui lòng nhập đầy đủ ngân hàng, số tài khoản và tên chủ tài khoản, hoặc để trống cả ba';
const BANK_ACCOUNT_NO_RE = /^\d{6,19}$/;
const BANK_ACCOUNT_NAME_RE = /^[A-Z0-9]+(?: [A-Z0-9]+)*$/;

const normalizeOptionalText = (value: string | null | undefined) => {
  if (typeof value !== 'string') return '';
  return value.trim();
};

interface Props {
  open: boolean;
  initialValues?: Building; // có = đang sửa, không có = thêm mới
  openInvoiceCount?: number; // số hóa đơn chưa trả đủ đang dùng tài khoản hiện tại của tòa nhà
  submitting: boolean;
  onCancel: () => void;
  onSubmit: (values: BuildingInput) => void;
}

export function BuildingFormModal({ open, initialValues, openInvoiceCount = 0, submitting, onCancel, onSubmit }: Props) {
  const [form] = Form.useForm<BuildingInput>();
  const [waterBillingType, setWaterBillingType] = useState<WaterBillingType>('PER_M3');
  const [bankState, setBankState] = useState<{ bankBin?: string | null; bankAccountNo?: string | null; bankAccountName?: string | null }>({});

  const hadBank = Boolean(initialValues?.bankBin && initialValues?.bankAccountNo && initialValues?.bankAccountName);
  const trimmedBin = normalizeOptionalText(bankState.bankBin);
  const trimmedAccountNo = normalizeOptionalText(bankState.bankAccountNo);
  const trimmedAccountName = normalizeOptionalText(bankState.bankAccountName);
  const hasNewBank = Boolean(trimmedBin && trimmedAccountNo && trimmedAccountName);
  const bankChanged = hadBank && hasNewBank && (
    trimmedBin !== initialValues?.bankBin
    || trimmedAccountNo !== initialValues?.bankAccountNo
    || trimmedAccountName !== initialValues?.bankAccountName
  );
  const showOldAccountPrompt = bankChanged && openInvoiceCount > 0;

  // Mỗi lần mở modal: đổ dữ liệu cũ (khi sửa) hoặc giá trị mặc định (khi thêm)
  useEffect(() => {
    if (!open) return;
    form.resetFields();
    if (initialValues) {
      form.setFieldsValue({
        ...initialValues,
        description: initialValues.description ?? undefined,
        bankBin: initialValues.bankBin ?? undefined,
        bankAccountNo: initialValues.bankAccountNo ?? undefined,
        bankAccountName: initialValues.bankAccountName ?? undefined,
        oldAccountStillValid: undefined,
      });
      setWaterBillingType(initialValues.waterBillingType);
      setBankState({
        bankBin: initialValues.bankBin ?? undefined,
        bankAccountNo: initialValues.bankAccountNo ?? undefined,
        bankAccountName: initialValues.bankAccountName ?? undefined,
      });
    } else {
      form.setFieldsValue({ waterBillingType: 'PER_M3', invoiceDueDay: 5 });
      setWaterBillingType('PER_M3');
      setBankState({});
    }
  }, [open, initialValues, form]);

  function hasAnyBankValue() {
    return Boolean(
      normalizeOptionalText(form.getFieldValue('bankBin'))
      || normalizeOptionalText(form.getFieldValue('bankAccountNo'))
      || normalizeOptionalText(form.getFieldValue('bankAccountName')),
    );
  }

  function handleFinish(values: BuildingInput) {
    const nextBin = normalizeOptionalText(values.bankBin) || null;
    const nextAccountNo = normalizeOptionalText(values.bankAccountNo) || null;
    const nextAccountName = normalizeOptionalText(values.bankAccountName) || null;
    const payload: BuildingInput = {
      ...values,
      bankBin: nextBin,
      bankAccountNo: nextAccountNo,
      bankAccountName: nextAccountName,
      oldAccountStillValid: showOldAccountPrompt ? values.oldAccountStillValid : undefined,
    };
    if (!showOldAccountPrompt) delete payload.oldAccountStillValid;
    onSubmit(payload);
  }

  return (
    <Modal
      open={open}
      title={initialValues ? 'Sửa tòa nhà' : 'Thêm tòa nhà'}
      okText="Lưu"
      cancelText="Hủy"
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={() => form.submit()}
      forceRender
    >
      <Form
        form={form}
        layout="vertical"
        onValuesChange={(_, allValues) => {
          setWaterBillingType(allValues.waterBillingType ?? 'PER_M3');
          setBankState({
            bankBin: allValues.bankBin,
            bankAccountNo: allValues.bankAccountNo,
            bankAccountName: allValues.bankAccountName,
          });
        }}
        onFinish={handleFinish}
      >
        <Typography.Title level={2} className="form-section-title">Thông tin tòa nhà</Typography.Title>
        <Form.Item name="name" label="Tên tòa nhà" rules={[{ required: true, message: 'Vui lòng nhập tên' }]}>
          <Input placeholder="VD: Nhà trọ Bách Khoa" />
        </Form.Item>
        <Form.Item name="address" label="Địa chỉ" rules={[{ required: true, message: 'Vui lòng nhập địa chỉ' }]}>
          <Input />
        </Form.Item>
        <Form.Item name="description" label="Mô tả">
          <Input.TextArea rows={2} />
        </Form.Item>
        <Divider />
        <Typography.Title level={2} className="form-section-title">Thông tin tính hóa đơn</Typography.Title>
        <Typography.Paragraph type="secondary">
          Đặt đơn giá cho cả tòa nhà. Để thiết lập giá điện theo bậc, mở Tùy chỉnh giá điện nước từ danh sách tòa nhà.
        </Typography.Paragraph>
        <Form.Item name="electricityPrice" label="Giá điện (đ/kWh)" rules={[{ required: true, message: 'Nhập giá điện' }]}>
          <InputNumber min={0} step={100} style={{ width: '100%' }} formatter={moneyFormatter} parser={moneyParser} />
        </Form.Item>
        <Form.Item name="waterBillingType" label="Cách tính tiền nước" rules={[{ required: true, message: 'Chọn cách tính tiền nước' }]}>
          <Radio.Group
            options={[
              { label: 'Theo số khối (m³)', value: 'PER_M3' },
              { label: 'Theo đầu người', value: 'PER_PERSON' },
            ]}
          />
        </Form.Item>
        <Form.Item name="waterPrice" label={waterBillingType === 'PER_PERSON' ? 'Giá nước (đ/người/tháng)' : 'Giá nước (đ/m³)'}
          rules={[{ required: true, message: 'Nhập giá nước' }]}>
          <InputNumber min={0} step={1000} style={{ width: '100%' }} formatter={moneyFormatter} parser={moneyParser} />
        </Form.Item>
        <Form.Item name="invoiceDueDay" label="Hạn đóng tiền (ngày trong tháng)"
          rules={[{ required: true, message: 'Nhập ngày hạn đóng tiền (1–28)' }]}>
          <InputNumber min={1} max={28} style={{ width: '100%' }} />
        </Form.Item>
        <Divider />
        <Typography.Title level={2} className="form-section-title">Tài khoản nhận tiền (VietQR)</Typography.Title>
        <Typography.Paragraph type="secondary">
          Nhập đủ cả ba trường để sinh mã QR chuyển khoản trên hóa đơn phát hành sau này, hoặc để trống cả ba.
        </Typography.Paragraph>
        <Form.Item
          name="bankBin"
          label="Ngân hàng"
          dependencies={['bankAccountNo', 'bankAccountName']}
          validateTrigger="onBlur"
          rules={[{
            validator: async (_, value: string | undefined) => {
              const bin = normalizeOptionalText(value);
              if (!bin) {
                if (hasAnyBankValue()) throw new Error(BANK_INCOMPLETE_MSG);
                return;
              }
              if (!BANK_BIN_SET.has(bin)) {
                throw new Error('Mã ngân hàng (BIN) không nằm trong danh sách NAPAS');
              }
            },
          }]}
        >
          <Select
            allowClear
            showSearch={{ optionFilterProp: 'label' }}
            placeholder="Chọn ngân hàng"
            options={BANK_OPTIONS}
          />
        </Form.Item>
        <Form.Item
          name="bankAccountNo"
          label="Số tài khoản"
          dependencies={['bankBin', 'bankAccountName']}
          validateTrigger="onBlur"
          rules={[{
            validator: async (_, value: string | undefined) => {
              const accountNo = normalizeOptionalText(value);
              if (!accountNo) {
                if (hasAnyBankValue()) throw new Error(BANK_INCOMPLETE_MSG);
                return;
              }
              if (!BANK_ACCOUNT_NO_RE.test(accountNo)) {
                throw new Error('Số tài khoản phải gồm 6–19 chữ số');
              }
            },
          }]}
        >
          <Input placeholder="VD: 0123456789" maxLength={19} inputMode="numeric" />
        </Form.Item>
        <Form.Item
          name="bankAccountName"
          label="Tên chủ tài khoản (in hoa không dấu)"
          dependencies={['bankBin', 'bankAccountNo']}
          validateTrigger="onBlur"
          rules={[{
            validator: async (_, value: string | undefined) => {
              const accountName = normalizeOptionalText(value);
              if (!accountName) {
                if (hasAnyBankValue()) throw new Error(BANK_INCOMPLETE_MSG);
                return;
              }
              if (accountName.length < 2 || accountName.length > 70 || !BANK_ACCOUNT_NAME_RE.test(accountName) || !/[A-Z]/.test(accountName)) {
                throw new Error('Tên chủ tài khoản phải viết in hoa không dấu (2–70 ký tự)');
              }
            },
          }]}
        >
          <Input placeholder="VD: NGUYEN VAN CHU" maxLength={70} />
        </Form.Item>
        {showOldAccountPrompt && (
          <>
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              title={`Tòa nhà đang có ${openInvoiceCount} hóa đơn chưa thanh toán đủ dùng tài khoản cũ.`}
              description="Chọn xem tài khoản cũ còn nhận được tiền hay không."
            />
            <Form.Item
              name="oldAccountStillValid"
              label="Tài khoản cũ còn nhận tiền không?"
              rules={[{ required: true, message: 'Vui lòng chọn phương án xử lý hóa đơn cũ' }]}
            >
              <Radio.Group>
                <Space orientation="vertical">
                  <Radio value={true}>Còn nhận — hóa đơn cũ giữ nguyên tài khoản cũ</Radio>
                  <Radio value={false}>Đã ngừng nhận — cập nhật chỉ dẫn sang tài khoản mới và báo khách thuê</Radio>
                </Space>
              </Radio.Group>
            </Form.Item>
          </>
        )}
      </Form>
    </Modal>
  );
}
