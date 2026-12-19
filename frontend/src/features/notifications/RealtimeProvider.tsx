import { useQueryClient } from '@tanstack/react-query';
import { App } from 'antd';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { io } from 'socket.io-client';
import { api, TOKEN_KEY } from '../../api/client';
import { formatVND } from '../../utils/format';
import { useAuth } from '../auth/AuthContext';

const Connectivity = createContext(false);
export const useRealtime = () => useContext(Connectivity);

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { message } = App.useApp();
  const client = useQueryClient();
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!user || !token) return;
    const origin = new URL(api.defaults.baseURL ?? '/api', window.location.origin).origin;
    const socket = io(origin, { auth: { token } });
    const invalidate = (...keys: string[][]) => keys.forEach((queryKey) => void client.invalidateQueries({ queryKey }));
    const invoicesChanged = () => invalidate(['invoices'], ['portal', 'invoices'], ['dashboard'], ['revenue']);
    const maintenanceChanged = () => invalidate(['landlord-maintenance'], ['portal', 'maintenance'], ['dashboard']);
    const notificationsChanged = () => invalidate(['notifications']);
    socket.on('connect', () => {
      setConnected(true);
      void client.invalidateQueries({ refetchType: 'active' });
    });
    socket.on('disconnect', () => setConnected(false));
    socket.on('notifications:changed', notificationsChanged);
    socket.on('notification:new', () => {
      notificationsChanged();
      void message.info({ key: 'notification:new', content: 'Bạn có thông báo mới' });
    });
    socket.on('invoice:changed', invoicesChanged);
    socket.on('maintenance:changed', maintenanceChanged);
    socket.on('invoice:paid', ({ roomName, amount }: { roomName: string; amount: number }) => {
      invoicesChanged();
      void message.success(`Phòng ${roomName} vừa thanh toán ${formatVND(amount)}`);
    });
    return () => {
      socket.disconnect();
      setConnected(false);
    };
  }, [client, message, user]);

  return <Connectivity.Provider value={connected}>{children}</Connectivity.Provider>;
}
