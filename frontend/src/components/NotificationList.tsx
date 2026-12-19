import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Empty, Tag, Typography, theme } from 'antd';
import dayjs from 'dayjs';
import { useNavigate } from 'react-router-dom';
import { notificationsApi } from '../api/notifications';
import type { NotificationCategory, NotificationGroup, NotificationItem } from '../types';

export const NOTIFICATION_TABS: { key: NotificationGroup | 'ALL'; label: string }[] = [
  { key: 'ALL', label: 'Tất cả' },
  { key: 'INVOICE', label: 'Hóa đơn' },
  { key: 'OVERDUE', label: 'Quá hạn' },
  { key: 'MAINTENANCE', label: 'Sự cố' },
];

type Tone = 'colorPrimary' | 'colorError' | 'colorWarning' | 'colorSuccess' | 'colorBorder';
const CATEGORY_TONE: Record<NotificationCategory, Tone> = {
  GENERAL: 'colorBorder',
  INVOICE_DRAFT_DIGEST: 'colorPrimary',
  INVOICE_ISSUED: 'colorPrimary',
  INVOICE_DUE_REMINDER: 'colorWarning',
  INVOICE_OVERDUE_REMINDER: 'colorError',
  INVOICE_OVERDUE_DIGEST: 'colorError',
  PAYMENT_RECEIVED: 'colorSuccess',
  MAINTENANCE: 'colorWarning',
};

function contextTags({ metadata }: NotificationItem) {
  if (!metadata) return [];
  const { buildingName, roomName, period } = metadata;
  return [
    buildingName && `Tòa ${buildingName}`,
    roomName && `Phòng ${roomName}`,
    period && `Kỳ ${period.slice(5)}/${period.slice(0, 4)}`,
  ].filter((tag): tag is string => Boolean(tag));
}

/** Danh sách thông báo dùng chung cho chuông và trang Thông báo: vạch màu theo loại, nhãn Tòa / Phòng / Kỳ. */
export function NotificationList({ items, onNavigate, emptyText }: {
  items: NotificationItem[];
  onNavigate?: () => void;
  emptyText: string;
}) {
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const markRead = useMutation({
    mutationFn: notificationsApi.markAsRead,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const open = (item: NotificationItem) => {
    if (!item.readAt) markRead.mutate(item.id);
    onNavigate?.();
    if (item.link) navigate(item.link);
  };

  if (!items.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} style={{ margin: '20px 0' }} />;

  return (
    <ul className="notification-list">
      {items.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            className="notification-item"
            onClick={() => open(item)}
            style={{
              borderInlineStartColor: token[CATEGORY_TONE[item.category]],
              background: item.readAt ? undefined : token.colorPrimaryBg,
            }}
          >
            <Typography.Text strong={!item.readAt} style={{ fontSize: 13 }}>
              {!item.readAt && <span className="sr-only">Chưa đọc: </span>}
              {item.title}
            </Typography.Text>
            <Typography.Paragraph ellipsis={{ rows: 2 }} type="secondary" style={{ margin: '2px 0 6px', fontSize: 12 }}>
              {item.body}
            </Typography.Paragraph>
            <div className="notification-item-meta">
              {contextTags(item).map((tag) => <Tag key={tag} style={{ marginInlineEnd: 0 }}>{tag}</Tag>)}
              <Typography.Text type="secondary" style={{ fontSize: 11, marginInlineStart: 'auto' }}>
                {dayjs(item.createdAt).format('HH:mm DD/MM/YYYY')}
              </Typography.Text>
            </div>
          </button>
        </li>
      ))}
    </ul>
  );
}
