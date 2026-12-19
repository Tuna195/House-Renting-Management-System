import { Router } from 'express';
import { requireAuth, requireRole } from '../../middlewares/auth';
import * as controller from './dashboard.controller';

const router = Router();

// Chỉ chủ nhà xem được số liệu tổng quan của mình
router.use(requireAuth, requireRole('LANDLORD'));

router.get('/summary', controller.summary); // GET /api/dashboard/summary
router.get('/revenue', controller.revenue);

export default router;
