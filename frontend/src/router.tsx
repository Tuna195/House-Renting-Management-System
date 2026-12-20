import { lazy, Suspense, type ComponentType } from 'react';
import { Spin } from 'antd';
import { createBrowserRouter, type RouteObject } from 'react-router-dom';
import { RequireAuth } from './features/auth/RequireAuth';
import { landlordNav, tenantNav, type NavItem } from './navigation';

const lazyPage = (load: () => Promise<{ default: ComponentType }>) => async () => ({
  Component: (await load()).default,
});
const loadingPage = <Spin fullscreen aria-label="Đang tải trang" />;
const ConnectedLayout = lazy(() => import('./layouts/AppLayout').then(({ ConnectedLayout }) => ({ default: ConnectedLayout })));

// Tự tạo route "Đang phát triển" cho các mục menu chưa làm (có owner trong navigation.tsx)
const comingSoonRoutes = (nav: NavItem[]): RouteObject[] =>
  nav.filter((item) => item.owner).map((item) => ({
    path: item.path,
    lazy: async () => {
      const { default: ComingSoonPage } = await import('./pages/ComingSoonPage');
      return { element: <ComingSoonPage item={item} /> };
    },
  }));

export const router = createBrowserRouter([
  { path: '/login', lazy: lazyPage(() => import('./features/auth/LoginPage')), hydrateFallbackElement: loadingPage },
  { path: '/register', lazy: lazyPage(() => import('./features/auth/RegisterPage')), hydrateFallbackElement: loadingPage },

  // Khu vực CHỦ NHÀ
  {
    path: '/',
    hydrateFallbackElement: loadingPage,
    element: (
      <RequireAuth role="LANDLORD">
        <Suspense fallback={loadingPage}><ConnectedLayout nav={landlordNav} title="Quản lý nhà trọ" /></Suspense>
      </RequireAuth>
    ),
    children: [
      { index: true, lazy: lazyPage(() => import('./pages/DashboardPage')) },
      { path: 'buildings', lazy: lazyPage(() => import('./features/buildings/BuildingsPage')) },
      { path: 'tenants', lazy: lazyPage(() => import('./features/tenants/TenantsPage')) },
      { path: 'rooms', lazy: lazyPage(() => import('./features/rooms/RoomsPage')) },
      { path: 'contracts', lazy: lazyPage(() => import('./features/contracts/ContractsPage')) },
      { path: 'contracts/:id', lazy: lazyPage(() => import('./features/contracts/ContractDetailPage')) },
      { path: 'rooms/:id', lazy: lazyPage(() => import('./features/rooms/RoomDetailPage')) },
      { path: 'room-map', lazy: async () => ({ Component: (await import('./features/rooms/RoomsPage')).RoomMapRedirect }) },
      { path: 'services', lazy: lazyPage(() => import('./features/services/ServicesPage')) },
      { path: 'meter-readings', lazy: lazyPage(() => import('./features/meter-readings/MeterReadingsPage')) },
      { path: 'invoices', lazy: lazyPage(() => import('./features/invoices/InvoicesPage')) },
      { path: 'invoices/:id', lazy: lazyPage(() => import('./features/invoices/InvoiceDetailPage')) },
      // Thêm trang thật ở đây
      { path: 'maintenance', lazy: lazyPage(() => import('./features/maintenance/MaintenancePage')) },
      { path: 'notifications', lazy: lazyPage(() => import('./features/notifications/NotificationsPage')) },
      ...comingSoonRoutes(landlordNav),
    ],
  },

  // Khu vực KHÁCH THUÊ
  {
    path: '/portal',
    hydrateFallbackElement: loadingPage,
    element: (
      <RequireAuth role="TENANT">
        <Suspense fallback={loadingPage}><ConnectedLayout nav={tenantNav} title="Cổng khách thuê" /></Suspense>
      </RequireAuth>
    ),
    children: [
      { index: true, lazy: lazyPage(() => import('./pages/TenantHomePage')) },
      { path: 'invoices', lazy: lazyPage(() => import('./features/portal/PortalInvoicesPage')) },
      { path: 'invoices/:id', lazy: lazyPage(() => import('./features/portal/PortalInvoiceDetailPage')) },
      { path: 'contract', lazy: lazyPage(() => import('./features/portal/PortalContractPage')) },
      { path: 'maintenance', lazy: lazyPage(() => import('./features/portal/MaintenancePage')) },
      { path: 'notifications', lazy: lazyPage(() => import('./features/notifications/NotificationsPage')) },
      ...comingSoonRoutes(tenantNav),
    ],
  },

  { path: '*', lazy: lazyPage(() => import('./pages/NotFoundPage')), hydrateFallbackElement: loadingPage },
]);
