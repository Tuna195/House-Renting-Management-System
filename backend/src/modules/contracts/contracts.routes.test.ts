import express from 'express';
import { beforeEach, expect, it, vi } from 'vitest';
import { signToken } from '../../middlewares/auth';
import { errorHandler } from '../../middlewares/error-handler';
import { createTestRequest } from '../../../test-utils/http-request';
import contractsRoutes from './contracts.routes';

vi.mock('../../config/env', () => ({
  env: { JWT_SECRET: 'contracts-route-local-test-secret', JWT_EXPIRES_IN: '1h' },
}));

const db = vi.hoisted(() => ({
  contract: { findFirst: vi.fn(), findMany: vi.fn() },
}));
vi.mock('../../lib/prisma', () => ({ prisma: db }));

const app = express();
app.use(express.json());
app.use('/api/contracts', contractsRoutes);
app.use(errorHandler);
const request = createTestRequest(app);
const landlord = { Authorization: `Bearer ${signToken({ id: 22, role: 'LANDLORD' })}` };
const tenant = { Authorization: `Bearer ${signToken({ id: 23, role: 'TENANT' })}` };

beforeEach(() => vi.resetAllMocks());

it.each([
  { headers: {}, status: 401, code: 'UNAUTHENTICATED' },
  { headers: tenant, status: 403, code: 'FORBIDDEN' },
])('rejects unauthenticated or tenant access with $status', async ({ headers, status, code }) => {
  const response = await request('/api/contracts', { headers });
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ code });
  expect(db.contract.findMany).not.toHaveBeenCalled();
});

it('returns 404 when another landlord requests a contract id', async () => {
  db.contract.findFirst.mockResolvedValue(null);
  const response = await request('/api/contracts/40', { headers: landlord });
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ code: 'NOT_FOUND' });
  expect(db.contract.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: 40, room: { building: { ownerId: 22 } } },
  }));
});

it.each([
  ['/api/contracts/01', 'GET'],
  ['/api/contracts/8', 'PATCH'],
])('rejects invalid ID or update data before Prisma (%s)', async (path, method) => {
  const response = await request(path, {
    method,
    headers: { ...landlord, 'Content-Type': 'application/json' },
    ...(method === 'PATCH' ? { body: JSON.stringify({ rentPrice: -1 }) } : {}),
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
  expect(db.contract.findFirst).not.toHaveBeenCalled();
});
