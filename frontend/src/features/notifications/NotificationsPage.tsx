import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Pagination, Segmented, Space, Spin, Switch, Typography } from 'antd';
import { useSearchParams } from 'react-router-dom';
import { notificationsApi } from '../../api/notifications';
import { NOTIFICATION_TABS, NotificationList } from '../../components/NotificationList';
import { PageHeading } from '../../components/PageHeading';
import type { NotificationGroup } from '../../types';
import { useAuth } from '../auth/AuthContext';
import { ConsentCard } from './ConsentCard';
import { WebPushCard } from './WebPushCard';

const PAGE_SIZE = 20;

/** Trang Thông báo dùng chung cho chủ nhà và khách thuê; bộ lọc nằm trên URL để giữ khi quay lại. */
export default function NotificationsPage() {
  const { message } = App.useApp();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useSearchParams();
  const group = NOTIFICATION_TABS.find(({ key }) => key === search.get('group'))?.key ?? 'ALL';
  const unread = search.get('unread') === '1';
  const page = Math.max(1, Number(search.get('page')) || 1);
  const params = { group: group === 'ALL' ? undefined : group as NotificationGroup, unread, page, pageSize: PAGE_SIZE } as const;

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['notifications', 'page', params],
    queryFn: () => notificationsApi.list(params),
    placeholderData: (previous) => previous,
  });
  const markAllRead = useMutation({
    mutationFn: notificationsApi.markAllAsRead,
    onSuccess: ({ count }) => {
      message.success(count ? `Đã đánh dấu ${count} thông báo là đã đọc` : 'Không còn thông báo chưa đọc');
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const update = (values: Record<string, string | undefined>) => setSearch((previous) => {
    const next = new URLSearchParams(previous);
    next.delete('page');
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    return next;
  }, { replace: true });

  return (
    <>
      <PageHeading title="Thông báo" description="Nhắc hạn đóng tiền, hóa đơn mới và cập nhật sự cố.">
        <Button disabled={!data?.unreadCount} loading={markAllRead.isPending} onClick={() => markAllRead.mutate()}>
          Đánh dấu tất cả đã đọc
        </Button>
      </PageHeading>
      <Card>
        <Space wrap size={[16, 12]} style={{ marginBottom: 12, width: '100%', justifyContent: 'space-between' }}>
          <Segmented value={group} options={NOTIFICATION_TABS.map(({ key, label }) => ({ value: key, label }))}
            onChange={(value) => update({ group: value === 'ALL' ? undefined : String(value) })} />
          <Space>
            <Switch id="notification-unread" size="small" checked={unread} onChange={(checked) => update({ unread: checked ? '1' : undefined })} />
            <label htmlFor="notification-unread">Chỉ chưa đọc</label>
          </Space>
        </Space>
        {isLoading ? (
          <div style={{ textAlign: 'center', padding: 32 }}><Spin /></div>
        ) : (
          <div style={{ opacity: isFetching ? 0.6 : 1 }}>
            <NotificationList items={data?.items ?? []} emptyText={unread || group !== 'ALL' ? 'Không có thông báo khớp bộ lọc' : 'Chưa có thông báo nào'} />
          </div>
        )}
        {!!data?.total && data.total > PAGE_SIZE && (
          <Pagination style={{ marginTop: 12, justifyContent: 'center' }} current={page} pageSize={PAGE_SIZE} total={data.total}
            showSizeChanger={false} onChange={(next) => setSearch((previous) => {
              const params = new URLSearchParams(previous);
              params.set('page', String(next));
              return params;
            })} />
        )}
        {!!data?.total && (
          <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8, fontSize: 12 }}>
            {data.total} thông báo, {data.unreadCount} chưa đọc
          </Typography.Text>
        )}
      </Card>
      {user && <WebPushCard userId={user.id} />}
      {user?.role === 'TENANT' && <ConsentCard />}
    </>
  );
}
