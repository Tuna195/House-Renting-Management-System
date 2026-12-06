import type { Request, Response } from 'express';
import { currentUser } from '../../middlewares/auth';
import { validationError } from '../../utils/api-errors';
import {
  invoiceFiltersSchema, invoiceParamsSchema,
  type CancelInvoiceInput, type GenerateInvoicesInput, type RecordPaymentInput, type UpdateDraftInput,
} from './invoices.schema';
import {
  applyPayment, cancelInvoice, generateInvoices, getInvoice, issueBulkInvoices, issueInvoice, listInvoices, updateDraftInvoice,
} from './invoices.service';

function invoiceId(req: Request) {
  const params = invoiceParamsSchema.safeParse(req.params);
  if (!params.success) throw validationError(params.error.issues);
  return params.data.id;
}

export async function list(req: Request, res: Response) {
  const filters = invoiceFiltersSchema.safeParse(req.query);
  if (!filters.success) throw validationError(filters.error.issues);
  res.json(await listInvoices(currentUser(req).id, filters.data));
}

export async function detail(req: Request, res: Response) {
  res.json(await getInvoice(currentUser(req).id, invoiceId(req)));
}

export async function generate(req: Request<Record<string, string>, unknown, GenerateInvoicesInput>, res: Response) {
  const result = await generateInvoices(currentUser(req).id, req.body);
  res.status(result.created > 0 ? 201 : 200).json(result);
}

export async function updateDraft(req: Request<Record<string, string>, unknown, UpdateDraftInput>, res: Response) {
  res.json(await updateDraftInvoice(currentUser(req).id, invoiceId(req), req.body));
}

export async function issue(req: Request, res: Response) {
  res.json(await issueInvoice(currentUser(req).id, invoiceId(req)));
}

export async function issueBulk(req: Request<Record<string, string>, unknown, GenerateInvoicesInput>, res: Response) {
  res.json(await issueBulkInvoices(currentUser(req).id, req.body));
}

export async function recordPayment(req: Request<Record<string, string>, unknown, RecordPaymentInput>, res: Response) {
  const ownerId = currentUser(req).id;
  const id = invoiceId(req);
  await applyPayment({ ...req.body, invoiceId: id, ownerId });
  res.status(201).json(await getInvoice(ownerId, id));
}

export async function cancel(req: Request<Record<string, string>, unknown, CancelInvoiceInput>, res: Response) {
  res.json(await cancelInvoice(currentUser(req).id, invoiceId(req), req.body));
}
