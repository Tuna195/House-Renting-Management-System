import { Alert } from 'antd';
import type { InvoiceIntegrity } from '../types';

/** Chỉ hiện khi dữ liệu hóa đơn đã phát hành lệch bản niêm phong; hóa đơn bình thường không thêm gì lên màn hình. */
export function IntegrityAlert({ integrity, audience }: { integrity?: InvoiceIntegrity; audience: 'LANDLORD' | 'TENANT' }) {
  if (integrity?.status !== 'TAMPERED') return null;
  return (
    <Alert
      type="error"
      showIcon
      title="Hóa đơn không khớp bản đã phát hành"
      description={audience === 'LANDLORD'
        ? `Phần bị lệch: ${integrity.mismatches.join(', ')}. Dữ liệu có thể đã bị sửa trực tiếp trong cơ sở dữ liệu; chưa nên thu tiền theo số hiện tại, hãy liên hệ người quản trị hệ thống.`
        : 'Số liệu đang hiển thị có thể đã bị thay đổi sau khi phát hành. Vui lòng liên hệ chủ nhà trước khi thanh toán.'}
      style={{ marginBottom: 12 }}
    />
  );
}
