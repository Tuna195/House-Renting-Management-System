import MeterReadingsPage from './features/meter-readings/MeterReadingsPage';
import { createBrowserRouter, type RouteObject } from 'react-router-dom';
import LoginPage from './features/auth/LoginPage';
import RegisterPage from './features/auth/RegisterPage';
import { RequireAuth } from './features/auth/RequireAuth';
import BuildingsPage from './features/buildings/BuildingsPage';
import TenantsPage from './features/tenants/TenantsPage';
import RoomsPage from './features/rooms/RoomsPage';
import InvoicesPage from './features/invoices/InvoicesPage';
import InvoiceDetailPage from './features/invoices/InvoiceDetailPage';
import ContractsPage from './features/contracts/ContractsPage';
import ContractDetailPage from './features/contracts/ContractDetailPage';
import RoomDetailPage from './features/rooms/RoomDetailPage';
import RoomMapPage from './features/rooms/RoomMapPage';
import ServicesPage from './features/services/ServicesPage';
import { AppLayout } from './layouts/AppLayout';
import { landlordNav, tenantNav, type NavItem } from './navigation';
import ComingSoonPage from './pages/ComingSoonPage';
import DashboardPage from './pages/DashboardPage';
import NotFoundPage from './pages/NotFoundPage';
import TenantHomePage from './pages/TenantHomePage';

import TenantContractPage from './features/portal/PortalContractPage';
import PortalInvoiceDetailPage from './features/portal/PortalInvoiceDetailPage';
import PortalInvoicesPage from './features/portal/PortalInvoicesPage';
import TenantMaintenancePage from './features/portal/MaintenancePage';
import LandlordMaintenancePage from './features/maintenance/MaintenancePage';
import NotificationsPage from './features/notifications/NotificationsPage';

// Tự tạo route "Đang phát triển" cho các mục menu chưa làm (có owner trong navigation.tsx)
const comingSoonRoutes = (nav: NavItem[]): RouteObject[] =>
  nav.filter((item) => item.owner).map((item) => ({ path: item.path, element: <ComingSoonPage item={item} /> }));

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },

  // Khu vực CHỦ NHÀ
  {
    path: '/',
    element: (
      <RequireAuth role="LANDLORD">
        <AppLayout nav={landlordNav} title="Quản lý nhà trọ" />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'buildings', element: <BuildingsPage /> },
      { path: 'tenants', element: <TenantsPage /> },
      { path: 'rooms', element: <RoomsPage /> },
      { path: 'contracts', element: <ContractsPage /> },
      { path: 'contracts/:id', element: <ContractDetailPage /> },
      { path: 'rooms/:id', element: <RoomDetailPage /> },
      { path: 'room-map', element: <RoomMapPage /> },
      { path: 'services', element: <ServicesPage /> },
      { path: 'meter-readings', element: <MeterReadingsPage /> },
      { path: 'invoices', element: <InvoicesPage /> },
      { path: 'invoices/:id', element: <InvoiceDetailPage /> },
      // Thêm trang thật ở đây
      { path: 'maintenance', element: <LandlordMaintenancePage /> }, // TV4 — Tuần 4
      { path: 'notifications', element: <NotificationsPage /> },
      ...comingSoonRoutes(landlordNav),
    ],
  },

  // Khu vực KHÁCH THUÊ
  {
    path: '/portal',
    element: (
      <RequireAuth role="TENANT">
        <AppLayout nav={tenantNav} title="Cổng khách thuê" />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <TenantHomePage /> },
      { path: 'invoices', element: <PortalInvoicesPage /> },
      { path: 'invoices/:id', element: <PortalInvoiceDetailPage /> },
      { path: 'contract', element: <TenantContractPage /> },
      { path: 'maintenance', element: <TenantMaintenancePage /> },
      { path: 'notifications', element: <NotificationsPage /> },
      ...comingSoonRoutes(tenantNav),
    ],
  },

  { path: '*', element: <NotFoundPage /> },
]);
