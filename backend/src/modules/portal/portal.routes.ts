import { Router } from 'express';
import { requireAuth, requireRole } from '../../middlewares/auth';
import { validateBody } from '../../middlewares/validate';
import * as controller from './portal.controller';
import { createMaintenanceSchema, reportTransferSchema } from './portal.schema';

const router = Router();

// Mọi API của portal: bắt buộc đăng nhập và phải có vai trò khách thuê (TENANT)
router.use(requireAuth, requireRole('TENANT'));

// GET /api/portal/me — Lấy thông tin phòng, tòa nhà và hợp đồng hiệu lực của khách thuê
router.get('/me', controller.getMe);

// GET /api/portal/invoices — Lấy danh sách hóa đơn của tôi (không gồm nháp DRAFT)
router.get('/invoices', controller.listInvoices);

// GET /api/portal/invoices/:id — Lấy chi tiết hóa đơn của tôi
router.get('/invoices/:id', controller.getInvoice);

// POST /api/portal/invoices/:id/report-transfer — Khách báo đã chuyển khoản (không tự đổi trạng thái hóa đơn)
router.post('/invoices/:id/report-transfer', validateBody(reportTransferSchema), controller.reportTransfer);

// GET /api/portal/maintenance — Lấy danh sách yêu cầu sự cố của tôi
router.get('/maintenance', controller.listMaintenance);

// POST /api/portal/maintenance — Gửi yêu cầu sự cố mới
router.post('/maintenance', validateBody(createMaintenanceSchema), controller.createMaintenance);

// GET /api/portal/contract/active — Lấy thông tin phòng và hợp đồng đang thuê
router.get('/contract/active', controller.getActiveContract);

// GET /api/portal/contract/history — Nhật ký thay đổi hợp đồng đang thuê (minh bạch với khách)
router.get('/contract/history', controller.getContractHistory);

export default router;
