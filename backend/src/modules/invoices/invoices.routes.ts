import { Router } from 'express';
import { requireAuth, requireRole } from '../../middlewares/auth';
import { validateBody } from '../../middlewares/validate';
import { cancel, detail, generate, issue, issueBulk, list, recordPayment, updateDraft } from './invoices.controller';
import { cancelInvoiceSchema, generateInvoicesSchema, recordPaymentSchema, updateDraftSchema } from './invoices.schema';

const router = Router();

router.use(requireAuth, requireRole('LANDLORD'));
router.get('/', list);
router.post('/generate', validateBody(generateInvoicesSchema), generate);
router.post('/issue-bulk', validateBody(generateInvoicesSchema), issueBulk);
router.get('/:id', detail);
router.patch('/:id', validateBody(updateDraftSchema), updateDraft);
router.post('/:id/issue', issue);
router.post('/:id/payments', validateBody(recordPaymentSchema), recordPayment);
router.post('/:id/cancel', validateBody(cancelInvoiceSchema), cancel);

export default router;
