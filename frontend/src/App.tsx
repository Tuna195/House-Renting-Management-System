import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntApp, ConfigProvider } from 'antd';
import viVN from 'antd/locale/vi_VN';
import dayjs from 'dayjs';
import 'dayjs/locale/vi';
import { RouterProvider } from 'react-router-dom';
import { AuthProvider } from './features/auth/AuthContext';
import { PwaStatus } from './pwa/PwaStatus';
import { router } from './router';

dayjs.locale('vi');

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
  },
});

// Thứ tự bọc: React Query → giao diện Ant Design (tiếng Việt) → đăng nhập → các trang
export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ConfigProvider locale={viVN} theme={{ token: {
        colorPrimary: '#2147a8',
        colorLink: '#2147a8',
        colorLinkHover: '#16337d',
        colorBgLayout: '#f5f6f8',
        colorText: '#16191f',
        colorTextSecondary: '#5a6170',
        colorBorder: '#d5d9e0',
        colorBorderSecondary: '#e3e6eb',
        fontFamily: "'Be Vietnam Pro', system-ui, sans-serif",
        colorTextDescription: 'rgba(0, 0, 0, 0.65)',
        colorTextPlaceholder: 'rgba(0, 0, 0, 0.56)', // mặc định 0.25 chỉ đạt 1.8:1, dưới chuẩn AA 4.5:1
        borderRadius: 8,
      } }}>
        <AntApp>
          <PwaStatus />
          <AuthProvider>
            <RouterProvider router={router} />
          </AuthProvider>
        </AntApp>
      </ConfigProvider>
    </QueryClientProvider>
  );
}
