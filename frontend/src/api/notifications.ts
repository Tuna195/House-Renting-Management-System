import { api } from './client';
import type { ConsentPurpose, NotificationItem, NotificationListParams, NotificationListResponse, UserConsent } from '../types';

export const notificationsApi = {
  list: async ({ group, unread, page, pageSize }: NotificationListParams = {}): Promise<NotificationListResponse> => {
    const res = await api.get<NotificationListResponse>('/notifications', {
      params: { group, unread: unread ? '1' : undefined, page: page && page > 1 ? String(page) : undefined, pageSize },
    });
    return res.data;
  },

  unreadCount: async (): Promise<{ unreadCount: number; latestId: number | null }> => {
    const res = await api.get<{ unreadCount: number; latestId: number | null }>('/notifications/unread-count');
    return res.data;
  },

  consents: async (): Promise<UserConsent[]> => (await api.get<UserConsent[]>('/notifications/consents')).data,
  pushConfig: async () => (await api.get<{ publicKey: string | null }>('/notifications/push')).data,
  subscribePush: (data: PushSubscriptionJSON) => api.put('/notifications/push/subscription', data),
  unsubscribePush: (endpoint: string) => api.delete('/notifications/push/subscription', { data: { endpoint } }),

  setConsent: async (purpose: ConsentPurpose, granted: boolean): Promise<UserConsent[]> =>
    (await api.put<UserConsent[]>('/notifications/consents', { purpose, granted })).data,

  markAsRead: async (id: number): Promise<NotificationItem> => {
    const res = await api.post<NotificationItem>(`/notifications/${id}/read`);
    return res.data;
  },

  markAllAsRead: async (): Promise<{ message: string; count: number }> => {
    const res = await api.post<{ message: string; count: number }>('/notifications/read-all');
    return res.data;
  },
};
