const vietnamDate = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric',
});
const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;

function vietnamDay(value: Date) {
  return Math.floor((value.getTime() + VIETNAM_OFFSET_MS) / 86_400_000);
}

export function formatInvoiceDate(value: string) {
  return vietnamDate.format(new Date(value));
}

export function isInvoiceOverdue(dueDate: string, now: Date = new Date()) {
  return invoiceDaysOverdue(dueDate, now) > 0;
}

export function invoiceDaysOverdue(dueDate: string, now: Date = new Date()) {
  return Math.max(0, vietnamDay(now) - vietnamDay(new Date(dueDate)));
}

const vietnamDateKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });

/** Ngày lịch Việt Nam của hạn đóng, dạng YYYY-MM-DD (cho DatePicker). */
export function invoiceDueDateKey(value: string) {
  return vietnamDateKey.format(new Date(value));
}

/** "2026-11-05" → nửa đêm Việt Nam, khớp cách backend lưu hạn đóng. */
export function toInvoiceDueDate(dateKey: string) {
  return `${dateKey}T00:00:00+07:00`;
}
