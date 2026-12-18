import type { Request, Response } from 'express';
import { currentUser } from '../../middlewares/auth';
import { requestMeta } from '../../utils/request-meta';
import * as authService from './auth.service';

export async function register(req: Request, res: Response) {
  res.status(201).json(await authService.register(req.body));
}

export async function login(req: Request, res: Response) {
  res.json(await authService.login(req.body, requestMeta(req)));
}

export async function me(req: Request, res: Response) {
  res.json(await authService.getMe(currentUser(req).id));
}

export async function logout(req: Request, res: Response) {
  await authService.logout(currentUser(req).id, requestMeta(req));
  res.status(204).end();
}
