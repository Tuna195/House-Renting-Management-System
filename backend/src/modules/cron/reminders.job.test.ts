import { expect, it } from 'vitest';
import { daysAfterDue, reminderSlot } from './reminders.job';

const due = new Date('2026-12-05T00:00:00+07:00');

it('U1: cả ngày hạn 05/12 giờ VN là DUE_TODAY, từ 00:00 ngày 06/12 mới quá hạn', () => {
  expect(reminderSlot(daysAfterDue(due, new Date('2026-12-05T23:55:00+07:00')))).toEqual({ stage: 'DUE_TODAY', cycleBucket: 'DUE:0' });
  expect(reminderSlot(daysAfterDue(due, new Date('2026-12-06T00:05:00+07:00')))).toEqual({ stage: 'OVERDUE', cycleBucket: 'OVERDUE:0' });
  expect(daysAfterDue(due, new Date('2026-12-03T08:30:00+07:00'))).toBe(-2);
});

it('mỗi chu kỳ 3 ngày quá hạn có một bucket; trước hạn 1-2 ngày dùng chung một bucket', () => {
  const buckets = [-3, -2, -1, 0, 1, 2, 3, 4, 6, 7].map((days) => reminderSlot(days)?.cycleBucket ?? null);
  expect(buckets).toEqual([null, 'UPCOMING', 'UPCOMING', 'DUE:0', 'OVERDUE:0', 'OVERDUE:0', 'OVERDUE:0', 'OVERDUE:1', 'OVERDUE:1', 'OVERDUE:2']);
});
