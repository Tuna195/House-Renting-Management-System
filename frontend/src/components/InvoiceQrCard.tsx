import { QrcodeOutlined } from '@ant-design/icons';
import { Alert, Card, Descriptions, Flex, QRCode, Space, Tag, Typography } from 'antd';
import type { ReactNode } from 'react';
import type { InvoiceIntegrity, InvoiceQrData, InvoiceStatus, QrUnavailableReason } from '../types';
import { formatVND } from '../utils/format';

export const QR_REASON_MESSAGES: Record<QrUnavailableReason, string> = {
  INTEGRITY_TAMPERED: 'Không hiển thị mã QR vì hóa đơn không khớp bản đã phát hành.',
  INVOICE_NOT_PAYABLE: 'Hóa đơn không ở trạng thái chờ thanh toán.',
  NO_REMAINING_AMOUNT: 'Hóa đơn không còn số tiền cần thanh toán.',
  NO_BANK_ACCOUNT: 'Hóa đơn chưa có thông tin tài khoản nhận tiền được niêm phong (chưa cấu hình lúc phát hành hoặc hóa đơn cũ).',
  DEMO_ACCOUNT_NOT_ALLOWED: 'Đang ở chế độ demo: tài khoản nhận tiền chưa nằm trong danh sách được phép sinh mã QR.',
};

const vnPartsFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour12: false,
});

/** Định dạng ISO → "HH:mm dd/mm/yyyy" theo giờ Việt Nam. */
export function formatQrAsOf(iso: string): string {
  const parts = Object.fromEntries(vnPartsFormat.formatToParts(new Date(iso)).map((part) => [part.type, part.value]));
  return `${parts.hour}:${parts.minute} ${parts.day}/${parts.month}/${parts.year}`;
}

export interface InvoiceQrCardProps {
  status: InvoiceStatus;
  totalAmount: number;
  paidAmount: number;
  paymentCode: string;
  qr?: InvoiceQrData | null;
  qrUnavailableReason?: QrUnavailableReason | null;
  integrity?: InvoiceIntegrity;
  audience: 'LANDLORD' | 'TENANT';
  actions?: ReactNode;
}

export function InvoiceQrCard({
  status,
  totalAmount,
  paidAmount,
  paymentCode,
  qr,
  qrUnavailableReason,
  integrity,
  audience,
  actions,
}: InvoiceQrCardProps) {
  const remaining = Math.max(0, totalAmount - paidAmount);
  const overpaid = Math.max(0, paidAmount - totalAmount);
  const isTampered = integrity?.status === 'TAMPERED' || qrUnavailableReason === 'INTEGRITY_TAMPERED';

  let body: ReactNode;
  if (isTampered) {
    body = (
      <Alert
        type="error"
        showIcon
        title="Không hiển thị mã QR thanh toán"
        description={audience === 'LANDLORD'
          ? 'Hóa đơn không khớp bản đã niêm phong. Hệ thống tạm ẩn mã QR để tránh thu tiền sai; vui lòng kiểm tra lại dữ liệu.'
          : 'Số liệu hóa đơn có thể đã bị thay đổi sau khi phát hành. Hệ thống tạm ẩn mã QR; vui lòng liên hệ chủ nhà trước khi chuyển tiền.'}
      />
    );
  } else if (status === 'PAID') {
    body = (
      <Alert
        type="success"
        showIcon
        title={overpaid > 0
          ? `Hóa đơn này đã được thanh toán đủ (đã trả dư ${formatVND(overpaid)}).`
          : 'Hóa đơn này đã được thanh toán đủ.'}
      />
    );
  } else if (status === 'CANCELLED') {
    body = <Alert type="info" showIcon title="Hóa đơn này đã bị hủy." />;
  } else if (status === 'DRAFT') {
    body = <Alert type="info" showIcon title="Hóa đơn nháp chưa có mã QR thanh toán." />;
  } else if (qr) {
    body = (
      <Flex vertical gap={12}>
        {qr.demo && (
          <Alert
            type="warning"
            showIcon
            title="Bản demo — chỉ dùng tài khoản được phép kiểm thử"
            description="Hệ thống không tự động xác nhận giao dịch. Vui lòng đối chiếu tên, số tài khoản, số tiền trước khi chuyển."
          />
        )}
        <div className="invoice-qr-layout">
          <div className="invoice-qr-code-box">
            <QRCode value={qr.payload} type="svg" errorLevel="M" bordered size={180} />
            {qr.demo && <Tag color="orange" style={{ marginInlineEnd: 0 }}>Chế độ demo</Tag>}
          </div>
          <div className="invoice-qr-meta">
            <Descriptions size="small" column={1} styles={{ label: { whiteSpace: 'nowrap' } }}>
              <Descriptions.Item label="Ngân hàng"><strong>{qr.bankName}</strong></Descriptions.Item>
              <Descriptions.Item label="Số tài khoản">
                <Typography.Text code copyable>{qr.accountNo}</Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="Chủ tài khoản"><strong>{qr.accountName}</strong></Descriptions.Item>
              <Descriptions.Item label="Số tiền">
                <strong className="money-num">{formatVND(qr.amount)}</strong>
              </Descriptions.Item>
              <Descriptions.Item label="Nội dung CK">
                <Typography.Text code copyable>{paymentCode}</Typography.Text>
              </Descriptions.Item>
            </Descriptions>
            <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
              Tính đến {formatQrAsOf(qr.asOf)}.
            </Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
              Kiểm tra số còn thiếu mới nhất trên portal trước khi chuyển.
            </Typography.Text>
            {actions && <div style={{ marginTop: 8 }}>{actions}</div>}
          </div>
        </div>
      </Flex>
    );
  } else {
    const reasonText = qrUnavailableReason
      ? QR_REASON_MESSAGES[qrUnavailableReason]
      : 'Chưa có mã QR thanh toán cho hóa đơn này.';
    body = (
      <Flex vertical gap={10}>
        <Alert type="info" showIcon title={reasonText} />
        <Typography.Text type="secondary" style={{ fontSize: 13 }}>
          Nội dung chuyển khoản: <Typography.Text code copyable>{paymentCode}</Typography.Text>
          {' · '}Số tiền còn thiếu: <strong className="money-num">{formatVND(remaining)}</strong>
        </Typography.Text>
        {actions && <div>{actions}</div>}
      </Flex>
    );
  }

  return (
    <Card
      title={(
        <Space>
          <QrcodeOutlined />
          <span>Thanh toán chuyển khoản VietQR</span>
          {qr?.demo && <Tag color="orange">Demo</Tag>}
        </Space>
      )}
      styles={{ body: { padding: 16 } }}
    >
      {body}
    </Card>
  );
}
