import { useCallback, useEffect, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { formatInvoiceDate } from '../features/invoices/invoiceDates';
import type { InvoiceItemRow, InvoiceStatus } from '../types';
import { formatPeriod, formatVND } from '../utils/format';
import { INVOICE_STATUS } from '../utils/status';

const ITEM_LABELS: Record<InvoiceItemRow['type'], string> = {
  RENT: 'Tiền phòng',
  ELECTRICITY: 'Tiền điện',
  WATER: 'Tiền nước',
  SERVICE: 'Dịch vụ',
  OTHER: 'Khoản khác',
  DISCOUNT: 'Giảm trừ',
};

const quantityFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 4 });

export interface PrintableInvoice {
  id: number;
  period: string;
  status: InvoiceStatus;
  totalAmount: number;
  paidAmount: number;
  dueDate: string;
  paymentCode: string;
  note?: string | null;
  building: { name: string; address?: string };
  room: { name: string };
  primaryTenant?: { fullName: string } | null;
  items: readonly InvoiceItemRow[];
}

/**
 * Quản lý trạng thái hiển thị bản in phiếu báo tiền khi bấm nút "In / Lưu PDF" hoặc nhấn Ctrl+P.
 * Chỉ gắn DOM bản in khi đang in để không làm trùng dữ liệu trên màn hình thường.
 */
export function useInvoicePrint() {
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    const handleBeforePrint = () => {
      flushSync(() => setPrinting(true));
    };
    const handleAfterPrint = () => {
      setPrinting(false);
    };

    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, []);

  const handlePrint = useCallback(() => {
    flushSync(() => setPrinting(true));
    window.print();
  }, []);

  return { printing, handlePrint };
}

export interface InvoicePrintViewProps {
  invoice: PrintableInvoice;
  printing: boolean;
}

export function InvoicePrintView({ invoice, printing }: InvoicePrintViewProps) {
  if (!printing) return null;

  const remaining = Math.max(0, invoice.totalAmount - invoice.paidAmount);

  return createPortal(
    <section className="invoice-print-only" aria-label="Phiếu báo tiền phòng">
      <div className="invoice-print-sheet">
        <header className="invoice-print-header">
          <div>
            <div className="invoice-print-building">{invoice.building.name}</div>
            {invoice.building.address && (
              <div className="invoice-print-address">{invoice.building.address}</div>
            )}
          </div>
          <div className="invoice-print-title-block">
            <h1 className="invoice-print-title">PHIẾU BÁO TIỀN PHÒNG</h1>
            <div className="invoice-print-period">{formatPeriod(invoice.period)}</div>
          </div>
        </header>

        <div className="invoice-print-meta">
          <div>
            <span>Phòng:</span> <strong>{invoice.room.name}</strong>
          </div>
          <div>
            <span>Người đại diện:</span> <strong>{invoice.primaryTenant?.fullName || '—'}</strong>
          </div>
          <div>
            <span>Hạn đóng:</span> <strong>{formatInvoiceDate(invoice.dueDate)}</strong>
          </div>
          <div>
            <span>Trạng thái:</span> <strong>{INVOICE_STATUS[invoice.status].label}</strong>
          </div>
        </div>

        <table className="invoice-print-table">
          <thead>
            <tr>
              <th style={{ width: 32 }}>#</th>
              <th>Khoản thu</th>
              <th className="num" style={{ width: 58 }}>SL</th>
              <th className="num" style={{ width: 96 }}>Đơn giá</th>
              <th className="num" style={{ width: 108 }}>Thành tiền</th>
            </tr>
          </thead>
          <tbody>
            {invoice.items.map((item, index) => (
              <tr key={item.id}>
                <td className="center">{index + 1}</td>
                <td>
                  <strong>{ITEM_LABELS[item.type]}</strong>
                  {item.description && <div className="invoice-print-item-desc">{item.description}</div>}
                </td>
                <td className="num">{quantityFormat.format(item.quantity)}</td>
                <td className="num">{formatVND(item.unitPrice)}</td>
                <td className="num">{formatVND(item.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="invoice-print-total-row">
              <td colSpan={4}>TỔNG CỘNG</td>
              <td className="num">{formatVND(invoice.totalAmount)}</td>
            </tr>
            {invoice.paidAmount > 0 && (
              <>
                <tr>
                  <td colSpan={4}>Đã thanh toán</td>
                  <td className="num">{formatVND(invoice.paidAmount)}</td>
                </tr>
                <tr className="invoice-print-remaining-row">
                  <td colSpan={4}>CÒN PHẢI ĐÓNG</td>
                  <td className="num">{formatVND(remaining)}</td>
                </tr>
              </>
            )}
          </tfoot>
        </table>

        {invoice.status !== 'CANCELLED' && invoice.status !== 'DRAFT' && (
          <div className="invoice-print-payment">
            <div className="invoice-print-payment-info">
              <div className="invoice-print-payment-heading">Thông tin chuyển khoản / thanh toán</div>
              <div>
                Nội dung chuyển khoản: <strong className="invoice-print-code">{invoice.paymentCode}</strong>
              </div>
              <div>
                Số tiền cần đóng:{' '}
                <strong>{invoice.status === 'PAID' ? '0 ₫ (Đã thanh toán đủ)' : formatVND(remaining)}</strong>
              </div>
              <div>
                Hạn thanh toán: <strong>{formatInvoiceDate(invoice.dueDate)}</strong>
              </div>
              {invoice.note && <div>Ghi chú: {invoice.note}</div>}
            </div>
            <div className="invoice-print-qr-placeholder" aria-label="Khung mã QR thanh toán">
              <span>VietQR</span>
              <small>(Tuần 8)</small>
            </div>
          </div>
        )}

        <footer className="invoice-print-signatures">
          <div>
            <strong>Người thuê phòng</strong>
            <span>(Ký, ghi rõ họ tên)</span>
          </div>
          <div>
            <strong>Chủ nhà / Quản lý</strong>
            <span>(Ký, ghi rõ họ tên)</span>
          </div>
        </footer>
      </div>
    </section>,
    document.body,
  );
}
