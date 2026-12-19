import { Router } from 'express';
import { requireAuth, requireRole } from '../../middlewares/auth';
import { validateBody } from '../../middlewares/validate';
import { cancel, detail, exportList, generate, issue, issueBulk, issueRun, list, preflight, recordPayment, roomOptions, updateDraft } from './invoices.controller';
import { buildingPeriodSchema, cancelInvoiceSchema, generateInvoicesSchema, invoiceIssueRunSchema, recordPaymentSchema, updateDraftSchema } from './invoices.schema';
import { listUnmatchedTransfers, matchUnmatchedTransfer } from './sepay-webhook';

const router = Router();

router.use(requireAuth, requireRole('LANDLORD'));
router.get('/', list);
router.get('/export', exportList);
router.get('/webhook-events', listUnmatchedTransfers);
router.post('/webhook-events/:id/match', matchUnmatchedTransfer);
router.get('/room-options', roomOptions);
router.post('/preflight', validateBody(generateInvoicesSchema), preflight);
router.post('/generate', validateBody(generateInvoicesSchema), generate);
router.post('/issue-bulk', validateBody(buildingPeriodSchema), issueBulk);
router.post('/issue-bulk/progress', validateBody(invoiceIssueRunSchema), issueRun);
router.get('/:id', detail);
router.patch('/:id', validateBody(updateDraftSchema), updateDraft);
router.post('/:id/issue', issue);
router.post('/:id/payments', validateBody(recordPaymentSchema), recordPayment);
router.post('/:id/cancel', validateBody(cancelInvoiceSchema), cancel);

export default router;
