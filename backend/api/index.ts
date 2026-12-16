// Điểm vào khi chạy trên Vercel (serverless).
// Vercel gọi app như một hàm xử lý request, nên không dùng app.listen() như src/index.ts.
import { app } from '../src/app';

export default app;
