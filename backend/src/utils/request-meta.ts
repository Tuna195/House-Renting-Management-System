import type { Request } from 'express';

export type RequestMeta = { ipAddress: string | null; userAgent: string | null };

export const requestMeta = (req: Request): RequestMeta => ({
  ipAddress: req.ip ?? null,
  userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
});
