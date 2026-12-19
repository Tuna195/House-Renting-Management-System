import type { AuthResponse, User } from '../types';
import { api } from './client';

export const authApi = {
  login: (data: { email: string; password: string }) =>
    api.post<AuthResponse>('/auth/login', data).then((r) => r.data),

  register: (data: { email: string; password: string; fullName: string; phone?: string }) =>
    api.post<AuthResponse>('/auth/register', data).then((r) => r.data),

  me: () => api.get<User>('/auth/me', { timeout: 6000 }).then((r) => r.data),

  // Gắn token trực tiếp: interceptor chạy sau khi AuthContext đã xóa token khỏi localStorage.
  logout: (token: string) => api.post('/auth/logout', null, { headers: { Authorization: `Bearer ${token}` } }),
};
