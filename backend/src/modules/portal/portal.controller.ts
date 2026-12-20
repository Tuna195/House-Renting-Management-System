import type { Request, Response } from 'express';
import { currentUser } from '../../middlewares/auth';
import { validationError } from '../../utils/api-errors';
import { portalInvoiceParamsSchema } from './portal.schema';
import * as service from './portal.service';
import { contractHistory } from '../contracts/contracts.service';

export async function getMe(req: Request, res: Response) {
  const user = currentUser(req);
  res.json(await service.getPortalMe(user.id));
}

export async function listInvoices(req: Request, res: Response) {
  const user = currentUser(req);
  res.json(await service.listPortalInvoices(user.id));
}

export async function getInvoice(req: Request, res: Response) {
  const params = portalInvoiceParamsSchema.safeParse(req.params);
  if (!params.success) {
    throw validationError(params.error.issues);
  }
  const user = currentUser(req);
  res.json(await service.getPortalInvoice(user.id, params.data.id));
}

export async function reportTransfer(req: Request, res: Response) {
  const params = portalInvoiceParamsSchema.safeParse(req.params);
  if (!params.success) {
    throw validationError(params.error.issues);
  }
  const user = currentUser(req);
  res.status(201).json(await service.reportPortalInvoiceTransfer(user.id, params.data.id, req.body));
}

export async function listMaintenance(req: Request, res: Response) {
  const user = currentUser(req);
  const items = await service.listMyMaintenance(user.id);
  res.json(items);
}

export async function createMaintenance(req: Request, res: Response) {
  const user = currentUser(req);
  const item = await service.createMaintenance(user.id, req.body);
  res.status(201).json(item);
}

export async function getActiveContract(req: Request, res: Response) {
  const user = currentUser(req);
  const contract = await service.findActiveContractOfUser(user.id);
  res.json(contract);
}


// Nhật ký thay đổi hợp đồng đang hiệu lực của khách: khách xem được ai sửa gì, khi nào, lý do gì.
export async function getContractHistory(req: Request, res: Response) {
  const contract = await service.findActiveContractOfUser(currentUser(req).id);
  res.json(contract ? await contractHistory(contract.id) : []);
}
