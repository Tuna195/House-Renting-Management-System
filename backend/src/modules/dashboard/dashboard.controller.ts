import type { Request, Response } from 'express';
import { currentUser } from '../../middlewares/auth';
import * as service from './dashboard.service';

export async function summary(req: Request, res: Response) {
  res.json(await service.getSummary(currentUser(req).id));
}
