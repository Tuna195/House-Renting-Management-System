import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middlewares/error-handler';
import api from './routes';

export const app = express();
// Tin cậy 1 lớp reverse proxy (Render) để req.ip phản ánh đúng IP client cho nhật ký kiểm toán.
app.set('trust proxy', 1);

app.use(helmet()); // thêm các header bảo mật cơ bản
app.use(cors({ origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()) }));
// Giữ nguyên byte body để kiểm chữ ký HMAC của endpoint cron nội bộ.
app.use(express.json({ limit: '10mb', verify: (req, _res, buf) => { (req as express.Request).rawBody = buf; } }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

app.use('/api', api);

// Hai middleware xử lý lỗi luôn đặt CUỐI CÙNG
app.use(notFoundHandler);
app.use(errorHandler);
