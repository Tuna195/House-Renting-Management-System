import { BellOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Drawer, Grid, Popover, Spin, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { notificationsApi } from '../api/notifications';
import { useAuth } from '../features/auth/AuthContext';
import type { NotificationGroup } from '../types';
import { NOTIFICATION_TABS, NotificationList } from './NotificationList';

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<NotificationGroup | 'ALL'>('ALL');
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const screens = Grid.useBreakpoint();
  const params = { group: group === 'ALL' ? undefined : group, pageSize: 10 as const };

  // Chỉ thăm dò số chưa đọc (rất nhẹ) mỗi 60 giây ± 10 giây để các trình duyệt không gọi trùng một nhịp;
  // tab ẩn thì React Query tự dừng. Danh sách chỉ tải khi mở chuông, và tải lại khi có tin mới (latestId đổi).
  const [pollMs] = useState(() => 50_000 + Math.round(Math.random() * 20_000));
  const summary = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: notificationsApi.unreadCount,
    refetchInterval: pollMs,
    refetchIntervalInBackground: false,
  });
  const { data, isLoading } = useQuery({
    queryKey: ['notifications', 'bell', params, summary.data?.latestId],
    queryFn: () => notificationsApi.list(params),
    enabled: open,
  });

  const markAllRead = useMutation({
    mutationFn: notificationsApi.markAllAsRead,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const unreadCount = summary.data?.unreadCount ?? 0;
  const allPath = user?.role === 'TENANT' ? '/portal/notifications' : '/notifications';

  const content = (
    <div style={{ width: screens.sm ? 360 : '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        {/* Trên ngăn kéo di động, tiêu đề "Thông báo" đã nằm ở đầu ngăn kéo. */}
        {screens.sm
          ? <Typography.Text strong>Thông báo{unreadCount > 0 && ` (${unreadCount} chưa đọc)`}</Typography.Text>
          : <Typography.Text type="secondary">{unreadCount > 0 && `${unreadCount} chưa đọc`}</Typography.Text>}
        {unreadCount > 0 && (
          <Button type="link" size="small" loading={markAllRead.isPending} onClick={() => markAllRead.mutate()} style={{ padding: 0 }}>
            Đánh dấu đã đọc
          </Button>
        )}
      </div>
      <Tabs size="small" activeKey={group} onChange={(key) => setGroup(key as typeof group)}
        items={NOTIFICATION_TABS.map(({ key, label }) => ({ key, label }))} style={{ marginBottom: 4 }} />
      {isLoading ? (
        <div style={{ textAlign: 'center', padding: '24px 0' }}><Spin size="small" /></div>
      ) : (
        <div style={{ maxHeight: 400, overflowY: 'auto' }}>
          <NotificationList items={data?.items ?? []} onNavigate={() => setOpen(false)} emptyText="Chưa có thông báo nào" />
        </div>
      )}
      <div style={{ borderTop: '1px solid #f0f0f0', paddingTop: 8, marginTop: 4, textAlign: 'center' }}>
        <Link to={allPath} onClick={() => setOpen(false)}>Xem tất cả thông báo</Link>
      </div>
    </div>
  );

  const trigger = (
    <Button type="text" shape="circle" aria-label={`Thông báo${unreadCount ? `, ${unreadCount} chưa đọc` : ''}`}
      onClick={screens.sm ? undefined : () => setOpen(true)}
      style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', marginRight: 8 }}>
      <Badge count={unreadCount} overflowCount={99} size="small" offset={[-2, 2]}>
        <BellOutlined style={{ fontSize: 18, color: '#475569' }} />
      </Badge>
    </Button>
  );

  // Màn hẹp: popover 360px tràn khỏi mép trái, nên mở dạng ngăn kéo toàn chiều rộng.
  if (!screens.sm) {
    return (
      <>
        {trigger}
        <Drawer placement="right" size="100%" open={open} onClose={() => setOpen(false)} title="Thông báo"
          styles={{ body: { paddingTop: 8 } }}>
          {content}
        </Drawer>
      </>
    );
  }

  return (
    <Popover content={content} trigger="click" open={open} onOpenChange={setOpen} placement="bottomRight">
      {trigger}
    </Popover>
  );
}
