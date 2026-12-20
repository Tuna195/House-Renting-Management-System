import { Router } from 'express';
import { requireAuth } from '../../middlewares/auth';
import { validateBody } from '../../middlewares/validate';
import * as notificationController from './notifications.controller';
import { consentUpdateSchema } from './notifications.schema';
import { pushConfig, removeSubscription, saveSubscription } from './web-push';

const router = Router();

// Toàn bộ API thông báo yêu cầu người dùng phải đăng nhập
router.use(requireAuth);

router.get('/', notificationController.list);
router.get('/unread-count', notificationController.unreadCount);
router.get('/push', pushConfig);
router.put('/push/subscription', saveSubscription);
router.delete('/push/subscription', removeSubscription);
router.get('/consents', notificationController.consents);
router.put('/consents', validateBody(consentUpdateSchema), notificationController.updateConsent);
router.post('/read-all', notificationController.markAllRead);
router.post('/:id/read', notificationController.markRead);

export default router;
