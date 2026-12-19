import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { authApi } from '../../api/auth';
import { isNetworkError, TOKEN_KEY } from '../../api/client';
import { clearPrivateCache, isCurrentToken, readPrivateData, savePrivateData } from '../../pwa/private-cache';
import { clearPushDevice } from '../../pwa/push-device';
import type { User } from '../../types';

interface AuthContextValue {
  user: User | null;
  loading: boolean; // đang kiểm tra token lúc mở trang
  login: (email: string, password: string) => Promise<User>;
  register: (data: { email: string; password: string; fullName: string; phone?: string }) => Promise<User>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// Bọc toàn bộ app để mọi component đều biết "ai đang đăng nhập"
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();

  // Mở trang mà đã có token → hỏi backend xem token còn hợp lệ không
  useEffect(() => {
    let generation = 0;
    async function loadUser() {
      const request = ++generation;
      const token = localStorage.getItem(TOKEN_KEY);
      let current: User | null = null;
      if (token) {
        try {
          current = await authApi.me();
          if (current.role === 'TENANT') await savePrivateData('session', token, current);
        } catch (error) {
          if (isNetworkError(error)) current = (await readPrivateData<User>('session', token))?.value ?? null;
        }
      }
      if (request === generation && (!token || isCurrentToken(token))) {
        setUser(current);
        setLoading(false);
      }
    }
    const sync = (event: StorageEvent) => {
      if (event.key !== TOKEN_KEY) return;
      queryClient.clear();
      setUser(null);
      setLoading(Boolean(event.newValue));
      void loadUser();
    };
    void loadUser();
    window.addEventListener('storage', sync);
    return () => {
      generation++;
      window.removeEventListener('storage', sync);
    };
  }, [queryClient]);

  const login = async (email: string, password: string) => {
    const result = await authApi.login({ email, password });
    clearPrivateCache();
    void clearPushDevice().catch(() => undefined);
    localStorage.setItem(TOKEN_KEY, result.token);
    if (result.user.role === 'TENANT') await savePrivateData('session', result.token, result.user);
    setUser(result.user);
    return result.user;
  };

  const register: AuthContextValue['register'] = async (data) => {
    const result = await authApi.register(data);
    clearPrivateCache();
    void clearPushDevice().catch(() => undefined);
    localStorage.setItem(TOKEN_KEY, result.token);
    setUser(result.user);
    return result.user;
  };

  const logout = () => {
    // Ghi nhật ký đăng xuất khi token còn; lỗi mạng không chặn việc đăng xuất ở máy này.
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) authApi.logout(token).catch(() => undefined);
    localStorage.removeItem(TOKEN_KEY);
    clearPrivateCache();
    void clearPushDevice().catch(() => undefined);
    queryClient.clear(); // xóa dữ liệu đã cache của người dùng cũ
    setUser(null);
  };

  return <AuthContext.Provider value={{ user, loading, login, register, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth phải được dùng bên trong <AuthProvider>');
  return ctx;
}

/** Trang chủ tương ứng với từng vai trò */
export const homePathOf = (user: User) => (user.role === 'LANDLORD' ? '/' : '/portal');
