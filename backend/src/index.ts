import { app } from './app';
import { env } from './config/env';
import { startScheduler } from './modules/cron/cron.scheduler';

app.listen(env.PORT, () => {
  console.log(`✅ API đang chạy tại http://localhost:${env.PORT}/api`);
  startScheduler();
});
