import bankBinsData from './bank-bins.json';

export interface BankBinEntry {
  bin: string;
  shortName: string;
  name: string;
  code: string;
}

export const BANK_BINS: readonly BankBinEntry[] = bankBinsData;

const BANK_BY_BIN = new Map(BANK_BINS.map((bank) => [bank.bin, bank]));

export function isValidBankBin(bin: string): boolean {
  return BANK_BY_BIN.has(bin);
}

export function getBankName(bin: string): string {
  return BANK_BY_BIN.get(bin)?.shortName ?? bin;
}

/** Che phần giữa số tài khoản để lưu nhật ký và hiển thị cảnh báo mà không lộ nguyên số. */
export function maskBankAccountNo(accountNo: string | null | undefined): string | null {
  if (!accountNo) return null;
  const trimmed = accountNo.trim();
  if (!trimmed) return null;
  if (trimmed.length < 4) return '*'.repeat(trimmed.length);
  const [prefixLen, suffixLen] = trimmed.length <= 6 ? [1, 2] : trimmed.length <= 8 ? [2, 2] : [3, 3];
  const maskedLen = trimmed.length - prefixLen - suffixLen;
  return `${trimmed.slice(0, prefixLen)}${'*'.repeat(maskedLen)}${trimmed.slice(-suffixLen)}`;
}
