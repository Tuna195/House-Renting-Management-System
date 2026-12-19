import { randomInt } from 'node:crypto';

// 30 ký tự: bỏ 0/O, 1/I/L và U để khách gõ tay ít nhầm.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
// Trọng số nguyên tố cùng nhau với 30: gõ sai một ký tự luôn làm lệch ký tự kiểm tra.
const WEIGHTS = [1, 7, 11, 13, 17, 19];

function checkChar(body: string) {
  const sum = [...body].reduce((total, char, index) => total + ALPHABET.indexOf(char) * WEIGHTS[index], 0);
  return ALPHABET[sum % ALPHABET.length];
}

/**
 * Mã chuyển khoản HD{YYMM}{6 ký tự ngẫu nhiên}{1 ký tự kiểm tra}, ví dụ HD2611K7M4P9X.
 * Không có dấu gạch (nhiều ngân hàng tự xóa) và không lộ contractId. Trùng thì unique chặn, lô tạo nháp thử lại với mã mới.
 */
export function newPaymentCode(period: string) {
  const body = Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `HD${period.slice(2, 4)}${period.slice(5, 7)}${body}${checkChar(body)}`;
}

/** Duyệt mọi mã hợp lệ trong nội dung chuyển khoản, kể cả khi ngân hàng đổi chữ thường. */
export function* paymentCodesIn(text: string) {
  for (const [, yymm, body, check] of text.toUpperCase().matchAll(/HD(\d{4})([2-9A-HJKMNP-TV-Z]{6})([2-9A-HJKMNP-TV-Z])/g)) {
    if (checkChar(body) === check) yield `HD${yymm}${body}${check}`;
  }
}

export function findPaymentCode(text: string) {
  return paymentCodesIn(text).next().value ?? null;
}
