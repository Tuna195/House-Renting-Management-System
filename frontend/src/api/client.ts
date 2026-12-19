import axios from 'axios';
import { clearPrivateCache } from '../pwa/private-cache';
import { clearPushDevice } from '../pwa/push-device';

export const TOKEN_KEY = 'token';

// Mọi lời gọi API đều đi qua `api` này.
// Khi dev: dùng '/api' (Vite proxy sang backend). Khi deploy: đặt VITE_API_URL = địa chỉ backend thật + '/api'
export const api = axios.create({ baseURL: import.meta.env.VITE_API_URL ?? '/api' });

// Tự gắn token vào mọi request
api.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Token hết hạn → xóa và quay về trang đăng nhập
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const activeToken = localStorage.getItem(TOKEN_KEY);
    if (error.response?.status === 401 && activeToken && error.config?.headers?.Authorization === `Bearer ${activeToken}`) {
      localStorage.removeItem(TOKEN_KEY);
      clearPrivateCache();
      void clearPushDevice().catch(() => undefined);
      window.location.href = '/login';
    }
    return Promise.reject(error);
  },
);

export const isNetworkError = (error: unknown) =>
  axios.isAxiosError(error) && !error.response && ['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT'].includes(error.code ?? '');

// Lấy câu thông báo lỗi tiếng Việt từ backend để hiển thị
export function getErrorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data: unknown = error.response?.data;
    if (typeof data === 'object' && data !== null && 'message' in data && typeof data.message === 'string') {
      return data.message;
    }
    return 'Không kết nối được máy chủ';
  }
  return 'Đã có lỗi xảy ra';
}
