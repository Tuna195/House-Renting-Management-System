import type { Row } from 'write-excel-file/browser';
import { invoicesApi, type InvoiceFilters } from '../../api/invoices';
import { INVOICE_STATUS } from '../../utils/status';
import { formatInvoiceDate } from './invoiceDates';

const headers = ['Kỳ', 'Tòa nhà', 'Phòng', 'Người đại diện', 'Mã thanh toán', 'Trạng thái',
  'Hạn đóng', 'Ngày thu đủ', 'Tổng tiền (₫)', 'Đã thu (₫)', 'Còn nợ (₫)'];
const textCell = (value: string) => ({ value, type: String });
const moneyCell = (value: number) => ({ value, type: Number, format: '#,##0' });

export async function exportInvoices(filters: Omit<InvoiceFilters, 'page' | 'pageSize'>) {
  const [rows, { default: writeXlsxFile }] = await Promise.all([
    invoicesApi.exportList(filters),
    import('write-excel-file/browser'),
  ]);
  const sheet: Row[] = [
    headers.map((value) => ({ value, type: String, fontWeight: 'bold' })),
    ...rows.map((row) => [
      textCell(filters.period), textCell(row.buildingName ?? ''), textCell(row.roomName),
      textCell(row.tenantName ?? ''), textCell(row.paymentCode), textCell(INVOICE_STATUS[row.status].label),
      textCell(formatInvoiceDate(row.dueDate)), textCell(row.settledAt ? formatInvoiceDate(row.settledAt) : ''),
      moneyCell(row.totalAmount), moneyCell(row.paidAmount),
      moneyCell(row.status === 'UNPAID' || row.status === 'PARTIAL' ? Math.max(0, row.totalAmount - row.paidAmount) : 0),
    ]),
  ];
  await writeXlsxFile(sheet, { sheet: 'Hóa đơn' }).toFile(`hoa-don-${filters.period}.xlsx`);
}
