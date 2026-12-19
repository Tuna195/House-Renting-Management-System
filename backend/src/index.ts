import { createServer } from 'node:http';
import { app } from './app';
import { env } from './config/env';
import { initRealtime } from './lib/realtime';
import { startScheduler } from './modules/cron/cron.scheduler';
import { configurePushSender } from './modules/notifications/web-push';

const server = createServer(app);
configurePushSender();
initRealtime(server);
server.listen(env.PORT, () => {
  console.log(`✅ API đang chạy tại http://localhost:${env.PORT}/api`);
  startScheduler();
});
