const NAPAS_GUID = 'A000000727';
const SERVICE_CODE_TO_ACCOUNT = 'QRIBFTTA';
const CURRENCY_VND = '704';
const COUNTRY_VN = 'VN';

const BIN_RE = /^\d{6}$/;
const ACCOUNT_NO_RE = /^\d{6,19}$/;
const ADD_INFO_RE = /^[A-Za-z0-9 ]{1,50}$/;

export interface VietQrPayloadInput {
  bin: string;
  accountNo: string;
  /** Số nguyên dương VND. */
  amount: number;
  /** Chỉ truyền paymentCode (không tên khách, số phòng, điện thoại, CCCD). */
  addInfo: string;
}

function tlv(id: string, value: string): string {
  const length = value.length;
  if (length > 99) throw new Error(`Giá trị EMVCo tag ${id} vượt quá 99 ký tự`);
  return `${id}${String(length).padStart(2, '0')}${value}`;
}

/** CRC-16/CCITT-FALSE: đa thức 0x1021, khởi tạo 0xFFFF, không đảo bit, không XOR cuối. */
export function crc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i += 1) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Ghép chuỗi VietQR động theo chuẩn EMVCo MPM / NAPAS247 (chuyển nhanh vào tài khoản QRIBFTTA).
 * Không đưa tên chủ tài khoản vào chuỗi; ứng dụng ngân hàng tự tra tên thật từ số tài khoản.
 *
 * shortcut: bản demo tự ghép chuỗi EMVCo cục bộ, không gọi dịch vụ ngoài; khi chạy chính thức
 * có thể thay hoặc bổ sung bằng API VietQR (tra tên chủ tài khoản và sinh mã) tại hàm này.
 */
export function buildVietQrPayload({ bin, accountNo, amount, addInfo }: VietQrPayloadInput): string {
  if (!BIN_RE.test(bin)) throw new Error('Mã BIN ngân hàng phải gồm đúng 6 chữ số');
  if (!ACCOUNT_NO_RE.test(accountNo)) throw new Error('Số tài khoản phải gồm 6–19 chữ số');
  const amountStr = String(amount);
  if (!Number.isSafeInteger(amount) || amount <= 0 || amountStr.length > 13) {
    throw new Error('Số tiền QR phải là số nguyên dương VND hợp lệ');
  }
  const cleanInfo = addInfo.trim();
  if (!ADD_INFO_RE.test(cleanInfo)) {
    throw new Error('Nội dung chuyển khoản QR chỉ gồm chữ không dấu, số và khoảng trắng (1–50 ký tự)');
  }

  const beneficiary = tlv('00', bin) + tlv('01', accountNo);
  const merchantAccountInfo = tlv('00', NAPAS_GUID) + tlv('01', beneficiary) + tlv('02', SERVICE_CODE_TO_ACCOUNT);
  const additionalData = tlv('08', cleanInfo);

  const payloadWithoutCrc =
    tlv('00', '01')
    + tlv('01', '12')
    + tlv('38', merchantAccountInfo)
    + tlv('53', CURRENCY_VND)
    + tlv('54', amountStr)
    + tlv('58', COUNTRY_VN)
    + tlv('62', additionalData)
    + '6304';

  return payloadWithoutCrc + crc16CcittFalse(payloadWithoutCrc);
}
