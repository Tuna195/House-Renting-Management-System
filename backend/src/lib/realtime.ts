import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { env } from '../config/env';
import { verifySession } from '../middlewares/auth';

type Change = 'notifications:changed' | 'notification:new' | 'invoice:changed' | 'invoice:paid' | 'maintenance:changed';
let io: Server | undefined;

const roomOf = (id: number) => `user:${id}`;

export function initRealtime(server: HttpServer) {
  const origins = env.CORS_ORIGIN.split(',').map((origin) => origin.trim());
  io = new Server(server, {
    cors: { origin: origins },
    allowRequest: (req, done) => done(null, !req.headers.origin || origins.includes(req.headers.origin)),
  });
  io.use((socket, next) => {
    try {
      const token: unknown = socket.handshake.auth.token;
      if (typeof token !== 'string') throw new Error('Missing token');
      socket.data.session = verifySession(token);
      next();
    } catch {
      next(new Error('Phiên đăng nhập không hợp lệ'));
    }
  });
  io.on('connection', (socket) => {
    const { user, expiresAt }: ReturnType<typeof verifySession> = socket.data.session;
    let timer: ReturnType<typeof setTimeout>;
    function scheduleExpiry() {
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) socket.disconnect(true);
      else timer = setTimeout(scheduleExpiry, Math.min(remaining, 2 ** 31 - 1));
    }
    void socket.join(roomOf(user.id));
    socket.once('disconnect', () => clearTimeout(timer));
    scheduleExpiry();
  });
  return io;
}

export function emitChange(userIds: Iterable<number>, change: Change, message?: { roomName: string; amount: number }) {
  if (!io) return;
  const rooms = [...new Set(userIds)].map(roomOf);
  if (rooms.length) io.to(rooms).emit(change, message);
}
