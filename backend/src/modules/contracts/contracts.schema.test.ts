import { expect, it } from 'vitest';
import { createContractSchema, updateContractSchema } from './contracts.schema';

const validContract = {
  roomId: 1,
  startDate: '2026-10-01',
  rentPrice: 3_000_000,
  deposit: 0,
  tenantIds: [2],
  primaryTenantId: 2,
  services: [{ serviceId: 4, quantity: 1 }],
};

it.each([
  [{ ...validContract, rentPrice: '3000000' }],
  [{ ...validContract, rentPrice: -1 }],
  [{ ...validContract, tenantIds: [] }],
  [{ ...validContract, services: [{ serviceId: 4, quantity: 0 }] }],
])('rejects invalid create data before service calls: %j', (input) => {
  expect(createContractSchema.safeParse(input).success).toBe(false);
});

it.each([
  [{ rentPrice: '3000000' }],
  [{ rentPrice: -1 }],
  [{ tenantIds: [] }],
  [{ services: [{ serviceId: 4, quantity: -1 }] }],
  [{ tenantIds: [2], primaryTenantId: 3 }],
])('rejects invalid partial updates: %j', (input) => {
  expect(updateContractSchema.safeParse(input).success).toBe(false);
});

it('allows clearing the end date to make a contract open-ended', () => {
  expect(updateContractSchema.safeParse({ endDate: null }).success).toBe(true);
});
