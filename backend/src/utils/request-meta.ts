import type { Request } from 'express';

export type RequestMeta = { ipAddress: string | null; userAgent: string | null };

// shortcut: req.ip là IP kết nối trực tiếp; sau reverse proxy cần app.set('trust proxy', ...) mới ra IP thật của khách.
export const requestMeta = (req: Request): RequestMeta => ({
  ipAddress: req.ip ?? null,
  userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
});
