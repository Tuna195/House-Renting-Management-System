import { Cron } from 'croner';
import { env } from '../../config/env';
import { drainUntilIdle, hasDeliveryChannels } from '../notifications/delivery';
import { runSystemJob, type CronJobName } from './cron.service';

const TIMEZONE = 'Asia/Ho_Chi_Minh';

// 01:00 ngày 1-5 hằng tháng: tải người dùng gần như bằng 0, bắt kịp phòng nhập chỉ số muộn.
const SCHEDULES: Record<CronJobName, string> = {
  'generate-drafts': '0 1 1-5 * *',
  // 08:30 hằng ngày: giờ hành chính, tách khỏi khung tạo nháp ban đêm.
  'send-reminders': '30 8 * * *',
  // 02:30 Chủ nhật: dọn dữ liệu quá hạn lưu giữ (Đặc tả 05).
  retention: '30 2 * * 0',
};

/** Lịch chạy trong tiến trình; chỉ là đầu kích hoạt mỏng, khóa chống chạy trùng nằm ở CronJobRun. */
export function startScheduler() {
  if (env.NODE_ENV === 'test') return [];
  const jobs = env.ENABLE_IN_PROCESS_CRON === 'false' ? [] : Object.entries(SCHEDULES).map(([job, pattern]) => new Cron(pattern, { timezone: TIMEZONE, protect: true }, async () => {
    const outcome = await runSystemJob(job as CronJobName, 'SCHEDULED');
    console.log(`[cron] ${job}:`, JSON.stringify(outcome));
  }));
  // Worker outbox mỗi phút: SKIP LOCKED nên nhiều instance cùng chạy vẫn không gửi trùng.
  if (!hasDeliveryChannels()) return jobs;
  const outbox = new Cron('* * * * *', { protect: true }, async () => {
    const outcome = await drainUntilIdle();
    if (outcome.claimed) console.log('[outbox]', JSON.stringify(outcome));
  });
  return [...jobs, outbox];
}
