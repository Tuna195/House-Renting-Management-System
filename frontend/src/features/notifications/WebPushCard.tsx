import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Flex, Typography } from 'antd';
import { isAxiosError } from 'axios';
import { getErrorMessage, TOKEN_KEY } from '../../api/client';
import { notificationsApi } from '../../api/notifications';
import { clearPushDevice, PUSH_DEVICE_CACHE, PUSH_DEVICE_PATH } from '../../pwa/push-device';

export function WebPushCard({ userId }: { userId: number }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const secure = window.isSecureContext;
  const supported = secure && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const config = useQuery({ queryKey: ['push-config'], queryFn: notificationsApi.pushConfig, enabled: import.meta.env.PROD });
  const consent = useQuery({ queryKey: ['consents'], queryFn: notificationsApi.consents, enabled: Boolean(config.data?.publicKey) });
  const device = useQuery({
    queryKey: ['push-device', userId],
    enabled: supported && Boolean(config.data?.publicKey),
    queryFn: async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration || Notification.permission !== 'granted') return false;
      const owner = await (await caches.open(PUSH_DEVICE_CACHE)).match(PUSH_DEVICE_PATH);
      return Boolean(await registration.pushManager.getSubscription()) && await owner?.text() === String(userId);
    },
  });
  const granted = consent.data?.some((entry) => entry.purpose === 'WEB_PUSH_REMINDER' && entry.granted) ?? false;
  const active = device.data && granted;
  const toggle = useMutation({
    mutationFn: async (next: boolean) => {
      const token = localStorage.getItem(TOKEN_KEY);
      if (!next) {
        const registration = await navigator.serviceWorker.getRegistration();
        const subscription = await registration?.pushManager.getSubscription();
        await clearPushDevice();
        if (subscription) await notificationsApi.unsubscribePush(subscription.endpoint);
        return;
      }
      // Xin quyền ngay trong thao tác bấm của người dùng trên iOS.
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Trình duyệt chưa cấp quyền thông báo.');
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration?.active || !config.data?.publicKey) throw new Error('Ứng dụng chưa sẵn sàng. Tải lại trang rồi thử lại.');
      const subscription = await registration.pushManager.getSubscription()
        ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: config.data.publicKey });
      if (!token || localStorage.getItem(TOKEN_KEY) !== token) return;
      await notificationsApi.subscribePush(subscription.toJSON());
      if (localStorage.getItem(TOKEN_KEY) !== token) return;
      if (!granted) client.setQueryData(['consents'], await notificationsApi.setConsent('WEB_PUSH_REMINDER', true));
      const cache = await caches.open(PUSH_DEVICE_CACHE);
      if (localStorage.getItem(TOKEN_KEY) === token) await cache.put(PUSH_DEVICE_PATH, new Response(String(userId)));
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['push-device', userId] }),
    onError: (error) => message.error(error instanceof Error && !isAxiosError(error) ? error.message : getErrorMessage(error)),
  });

  return (
    <Card title="Thông báo trên thiết bị này" style={{ marginTop: 16 }}>
      <Flex vertical gap={12} align="start">
        <Typography.Text type="secondary">{!import.meta.env.PROD || config.data?.publicKey === null
          ? 'Web Push chưa được cấu hình trên bản đang mở.'
          : !supported
            ? 'Mở bản HTTPS bằng trình duyệt hỗ trợ. Trên iPhone hoặc iPad, thêm ứng dụng vào màn hình chính rồi mở từ biểu tượng.'
            : 'Nhận thông báo ngay cả khi đã đóng ứng dụng. Bạn có thể tắt bất kỳ lúc nào.'}</Typography.Text>
        {supported && config.data?.publicKey && (
          <Button loading={toggle.isPending || device.isLoading || consent.isLoading} onClick={() => toggle.mutate(!active)}>
            {active ? 'Tắt trên thiết bị này' : 'Bật thông báo trên thiết bị này'}
          </Button>
        )}
      </Flex>
    </Card>
  );
}
