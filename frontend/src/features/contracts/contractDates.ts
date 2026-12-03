import dayjs from 'dayjs';

export function isExpiringWithinDays(endDate: string | null, days: number, today = dayjs()) {
  if (!endDate) return false;
  const end = dayjs(endDate).startOf('day');
  const start = today.startOf('day');
  return !end.isBefore(start) && !end.isAfter(start.add(days, 'day'));
}
