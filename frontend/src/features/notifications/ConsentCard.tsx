import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Card, Flex, Switch, Typography } from 'antd';
import { getErrorMessage } from '../../api/client';
import { notificationsApi } from '../../api/notifications';
import type { ConsentPurpose } from '../../types';

const PURPOSES: { purpose: ConsentPurpose; label: string; description: string }[] = [
  { purpose: 'WEB_PUSH_REMINDER', label: 'Cho phép Web Push', description: 'Bật trên từng thiết bị ở mục trên. Tắt tại đây để ngừng Web Push trên mọi thiết bị.' },
  { purpose: 'EMAIL_REMINDER', label: 'Email', description: 'Nhắc hạn đóng tiền gửi vào hộp thư.' },
];

/** Khách tự bật/tắt kênh nhắc nợ ngoài ứng dụng; mỗi lần đổi được lưu kèm thời điểm và phiên bản điều khoản. */
export function ConsentCard() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const consents = useQuery({ queryKey: ['consents'], queryFn: notificationsApi.consents });
  const update = useMutation({
    mutationFn: ({ purpose, granted }: { purpose: ConsentPurpose; granted: boolean }) => notificationsApi.setConsent(purpose, granted),
    onSuccess: (data, { granted }) => {
      queryClient.setQueryData(['consents'], data);
      message.success(granted ? 'Đã bật nhận nhắc nợ qua kênh này' : 'Đã tắt, hệ thống ngừng gửi qua kênh này');
    },
    onError: (error) => message.error(getErrorMessage(error)),
  });

  return (
    <Card title="Kênh nhận nhắc nợ" style={{ marginTop: 16 }} loading={consents.isLoading}>
      <Flex vertical gap={16}>
        {PURPOSES.map(({ purpose, label, description }) => (
          <Flex key={purpose} gap={12} align="flex-start">
            <Switch
              id={`consent-${purpose}`}
              checked={consents.data?.find((row) => row.purpose === purpose)?.granted ?? false}
              loading={update.isPending && update.variables?.purpose === purpose}
              onChange={(granted) => update.mutate({ purpose, granted })}
            />
            <div>
              <label htmlFor={`consent-${purpose}`}><Typography.Text strong>{label}</Typography.Text></label>
              <Typography.Text type="secondary" style={{ display: 'block' }}>{description}</Typography.Text>
            </div>
          </Flex>
        ))}
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          Thông báo trong ứng dụng luôn bật vì gắn với hợp đồng thuê. Nội dung gửi ra ngoài không kèm số tiền, CCCD hay số điện thoại.
        </Typography.Text>
      </Flex>
    </Card>
  );
}
