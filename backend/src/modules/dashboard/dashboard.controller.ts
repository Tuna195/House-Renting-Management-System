import type { Request, Response } from 'express';
import { currentUser } from '../../middlewares/auth';
import { validationError } from '../../utils/api-errors';
import { httpIdSchema } from '../../validation/id.schema';
import * as service from './dashboard.service';

export async function summary(req: Request, res: Response) {
  const buildingId = httpIdSchema.optional().safeParse(req.query.buildingId);
  if (!buildingId.success) throw validationError(buildingId.error.issues);
  res.json(await service.getSummary(currentUser(req).id, new Date(), buildingId.data));
}

export async function revenue(req: Request, res: Response) {
  const buildingId = httpIdSchema.optional().safeParse(req.query.buildingId);
  if (!buildingId.success) throw validationError(buildingId.error.issues);
  res.json(await service.getRevenue(currentUser(req).id, new Date(), buildingId.data));
}
