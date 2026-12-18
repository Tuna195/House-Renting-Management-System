import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntApp, ConfigProvider } from 'antd';
import viVN from 'antd/locale/vi_VN';
import dayjs from 'dayjs';
import 'dayjs/locale/vi';
import { RouterProvider } from 'react-router-dom';
import { AuthProvider } from './features/auth/AuthContext';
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
        colorPrimary: '#0958d9', // #1677ff chỉ đạt 4.1:1 với chữ trắng, dưới chuẩn WCAG AA 4.5:1
        colorLink: '#0958d9',
        colorLinkHover: '#003eb3',
        colorTextDescription: 'rgba(0, 0, 0, 0.65)',
        colorTextPlaceholder: 'rgba(0, 0, 0, 0.56)', // mặc định 0.25 chỉ đạt 1.8:1, dưới chuẩn AA 4.5:1
        borderRadius: 8,
      } }}>
        <AntApp>
          <AuthProvider>
            <RouterProvider router={router} />
          </AuthProvider>
        </AntApp>
      </ConfigProvider>
    </QueryClientProvider>
  );
}
