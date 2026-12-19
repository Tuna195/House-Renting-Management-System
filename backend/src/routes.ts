import meterRoutes from './modules/meter-readings/meter-readings.routes';
import { Router } from 'express';
import authRoutes from './modules/auth/auth.routes';
import buildingRoutes from './modules/buildings/buildings.routes';
import tenantRoutes from './modules/tenants/tenants.routes';
import roomRoutes from './modules/rooms/rooms.routes';
import invoiceRoutes from './modules/invoices/invoices.routes';
import contractRoutes from './modules/contracts/contracts.routes';
import serviceRoutes from './modules/services/services.routes';
import dashboardRoutes from './modules/dashboard/dashboard.routes';
import { receiveSePayWebhook } from './modules/invoices/sepay-webhook';

import portalRoutes from './modules/portal/portal.routes';
import notificationRoutes from './modules/notifications/notifications.routes';
import maintenanceRoutes from './modules/maintenance/maintenance.routes';
import { internalCronRoutes, ownerCronRoutes } from './modules/cron/cron.routes';

// Nơi gắn tất cả các module vào /api. Thêm module mới thì thêm 1 dòng ở đây.
const api = Router();
api.post('/payments/webhook', receiveSePayWebhook);

api.get('/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

api.use('/auth', authRoutes);
api.use('/buildings', buildingRoutes);
api.use('/tenants', tenantRoutes);
api.use('/rooms', roomRoutes);
api.use('/services', serviceRoutes); // TV1 — Tuần 4
api.use('/portal', portalRoutes); // TV4 — Tuần 3 (Cổng khách thuê: Báo sự cố, Tuần 5 thêm HĐ, hóa đơn)
api.use('/notifications', notificationRoutes); // TV4 — Tuần 4 (Hệ thống thông báo dùng chung)
api.use('/maintenance', maintenanceRoutes); // TV4 — Tuần 4 (Quản lý sự cố phía chủ nhà)
api.use('/meter-readings', meterRoutes);
api.use('/invoices/cron', ownerCronRoutes); // TV3 — Cron Job (đặt trước /invoices để không rơi vào /:id)
api.use('/invoices', invoiceRoutes);
api.use('/internal/cron', internalCronRoutes);
api.use('/contracts', contractRoutes); // TV2 — Tuần 4
api.use('/dashboard', dashboardRoutes); // TV1 — Tuần 6

// TODO — các module sẽ thêm (xem docs/05-api.md để biết ai phụ trách):
// api.use('/payments', paymentRoutes);            // TV2 — Tuần 8 (VietQR + webhook)
// api.use('/push', pushRoutes);                   // TV4 — Tuần 9

export default api;
