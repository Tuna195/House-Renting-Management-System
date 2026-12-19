const PREFIX = 'hrms-offline:';
const MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 30;
type Ciphertext = { savedAt: number; iv: string; data: string };
const encode = (bytes: Uint8Array) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
const decode = (value: string) => Uint8Array.from(atob(value), (byte) => byte.charCodeAt(0));

function storedKeys() {
  return Object.keys(localStorage).filter((key) => key.startsWith(PREFIX));
}

export function clearPrivateCache() {
  storedKeys().forEach((key) => localStorage.removeItem(key));
}

export function isCurrentToken(token: string) {
  return localStorage.getItem('token') === token;
}

export function isValidCachedSession(token: string) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const exp = JSON.parse(atob(payload)).exp;
    return typeof exp === 'number' && exp * 1000 > Date.now();
  } catch {
    return false;
  }
}

async function encryptionKey(token: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

function readEntry(key: string): Ciphertext | null {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; }
}

export async function savePrivateData<T>(key: string, token: string, value: T) {
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(key) },
      await encryptionKey(token), new TextEncoder().encode(JSON.stringify(value)));
    if (!isCurrentToken(token)) return;
    const now = Date.now();
    const entries = storedKeys().filter((item) => item !== `${PREFIX}session` && item !== PREFIX + key)
      .map((item) => ({ item, savedAt: readEntry(item)?.savedAt ?? 0 }))
      .sort((a, b) => b.savedAt - a.savedAt);
    entries.forEach(({ item, savedAt }, index) => {
      if (now - savedAt > MAX_AGE || index >= MAX_ENTRIES - 1) localStorage.removeItem(item);
    });
    localStorage.setItem(PREFIX + key, JSON.stringify({ savedAt: now, iv: encode(iv), data: encode(new Uint8Array(data)) }));
  } catch {
    // Đọc online vẫn hoạt động khi trình duyệt không có Web Crypto hoặc không cho lưu cục bộ.
  }
}

export async function readPrivateData<T>(key: string, token: string) {
  try {
    const entry = readEntry(PREFIX + key);
    if (!entry || !isValidCachedSession(token) || Date.now() - entry.savedAt > MAX_AGE) return undefined;
    const data = await crypto.subtle.decrypt({
      name: 'AES-GCM', iv: decode(entry.iv), additionalData: new TextEncoder().encode(key),
    }, await encryptionKey(token), decode(entry.data));
    if (!isCurrentToken(token)) return undefined;
    return { value: JSON.parse(new TextDecoder().decode(data)) as T, savedAt: entry.savedAt };
  } catch {
    return undefined;
  }
}

export function removePrivateData(key: string) {
  localStorage.removeItem(PREFIX + key);
}
