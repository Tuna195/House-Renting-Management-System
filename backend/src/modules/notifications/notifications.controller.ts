import type { Request, Response } from 'express';
import { validationError } from '../../utils/api-errors';
import { requestMeta } from '../../utils/request-meta';
import { notificationListQuerySchema } from './notifications.schema';
import * as notificationService from './notifications.service';

export async function list(req: Request, res: Response) {
  const query = notificationListQuerySchema.safeParse(req.query);
  if (!query.success) throw validationError(query.error.issues);
  res.json(await notificationService.listMyNotifications(req.user!.id, query.data));
}

export async function unreadCount(req: Request, res: Response) {
  res.json(await notificationService.unreadSummary(req.user!.id));
}

export async function markRead(req: Request, res: Response) {
  const notificationId = Number(req.params.id);
  const updated = await notificationService.markAsRead(req.user!.id, notificationId);
  res.json(updated);
}

export async function markAllRead(req: Request, res: Response) {
  const result = await notificationService.markAllAsRead(req.user!.id);
  res.json({ message: 'Đã đánh dấu tất cả thông báo là đã đọc', count: result.count });
}

export async function consents(req: Request, res: Response) {
  res.json(await notificationService.listConsents(req.user!.id));
}

export async function updateConsent(req: Request, res: Response) {
  res.json(await notificationService.setConsent(req.user!.id, req.body, requestMeta(req)));
}
