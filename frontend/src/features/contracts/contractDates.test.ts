import dayjs from 'dayjs';
import { expect, it } from 'vitest';
import { isExpiringWithinDays } from './contractDates';

it('includes contracts ending today or on day 30, but excludes past and later dates', () => {
  const today = dayjs('2026-11-28T12:00:00');
  expect(isExpiringWithinDays('2026-11-28', 30, today)).toBe(true);
  expect(isExpiringWithinDays('2026-12-28', 30, today)).toBe(true);
  expect(isExpiringWithinDays('2026-11-27', 30, today)).toBe(false);
  expect(isExpiringWithinDays('2026-12-29', 30, today)).toBe(false);
  expect(isExpiringWithinDays(null, 30, today)).toBe(false);
});
