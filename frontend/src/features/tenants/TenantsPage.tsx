import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Empty, Input, Popconfirm, Space, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { getErrorMessage } from '../../api/client';
import { tenantsApi } from '../../api/tenants';
import { PageHeading } from '../../components/PageHeading';
import type { Tenant, TenantInput } from '../../types';
import { CreateAccountModal } from './CreateAccountModal';
import { TenantFormModal } from './TenantFormModal';
import { compareText } from '../../utils/table';

const QUERY_KEY = ['tenants'];

export default function TenantsPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Tenant | 'new' | null>(null);
  const [searchText, setSearchText] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [accountTenant, setAccountTenant] = useState<Tenant | null>(null);
  const [revealed, setRevealed] = useState<Record<number, string>>({});

  const {
    data = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: [...QUERY_KEY, searchQuery],
    queryFn: () => tenantsApi.list(searchQuery ? { q: searchQuery } : undefined),
  });

  const saveMutation = useMutation({
    mutationFn: (values: TenantInput) =>
      editing && editing !== 'new' ? tenantsApi.update(editing.id, values) : tenantsApi.create(values),
    onSuccess: () => {
      message.success('Đã lưu khách thuê');
      setEditing(null);
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (mutationError) => message.error(getErrorMessage(mutationError)),
  });

  const deleteMutation = useMutation({
    mutationFn: tenantsApi.remove,
    onSuccess: () => {
      message.success('Đã xóa khách thuê');
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (mutationError) => message.error(getErrorMessage(mutationError)),
  });

  const accountMutation = useMutation({
    mutationFn: ({ tenant, credentials }: { tenant: Tenant; credentials: { email: string; password: string } }) =>
      tenantsApi.createAccount(tenant.id, {
        ...credentials,
        fullName: tenant.fullName,
        phone: tenant.phone,
      }),
    onSuccess: () => {
      message.success('Đã cấp tài khoản cho khách thuê');
      setAccountTenant(null);
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (mutationError) => message.error(getErrorMessage(mutationError)),
  });

  const revealMutation = useMutation({
    mutationFn: tenantsApi.revealIdNumber,
    onSuccess: ({ idNumber }, id) => setRevealed((current) => ({ ...current, [id]: idNumber })),
    onError: (mutationError) => message.error(getErrorMessage(mutationError)),
  });

  const anonymizeMutation = useMutation({
    mutationFn: tenantsApi.anonymize,
    onSuccess: () => {
      message.success('Đã ẩn danh khách thuê');
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (mutationError) => message.error(getErrorMessage(mutationError)),
  });

  const hideIdNumber = (id: number) => setRevealed(({ [id]: _hidden, ...rest }) => rest);

  const columns: ColumnsType<Tenant> = [
    {
      title: 'Họ tên',
      dataIndex: 'fullName',
      sorter: (a, b) => compareText(a.fullName, b.fullName),
      render: (name: string, tenant) => (
        <>
          <b>{name}</b>
          <br />
          {tenant.anonymizedAt ? <Tag>Đã ẩn danh</Tag> : <small>{tenant.phone}</small>}
        </>
      ),
    },
    {
      title: 'Phòng',
      dataIndex: 'currentRoom',
      sorter: (a, b) => compareText(a.currentRoom?.name, b.currentRoom?.name),
      render: (_, tenant) =>
        tenant.currentRoom ? (
          <Link to={`/rooms/${tenant.currentRoom.id}`}>{tenant.currentRoom.name}</Link>
        ) : (
          <Tag>Chưa ở</Tag>
        ),
    },
    {
      title: 'CCCD',
      dataIndex: 'idNumberMasked',
      render: (masked: string | null, tenant) => {
        if (!masked) return '—';
        const full = revealed[tenant.id];
        return (
          <Space size={4}>
            <span>{full ?? masked}</span>
            <Button
              type="link"
              size="small"
              aria-label={`${full ? 'Ẩn' : 'Xem'} số CCCD của ${tenant.fullName}`}
              loading={revealMutation.isPending && revealMutation.variables === tenant.id}
              onClick={() => (full ? hideIdNumber(tenant.id) : revealMutation.mutate(tenant.id))}
            >
              {full ? 'Ẩn' : 'Xem'}
            </Button>
          </Space>
        );
      },
    },
    {
      title: 'Quê quán',
      dataIndex: 'hometown',
      sorter: (a, b) => compareText(a.hometown, b.hometown),
      render: (hometown: string | null) => hometown || '—',
    },
    {
      title: 'Email',
      dataIndex: 'email',
      render: (email: string | null) => email || '—',
    },
    {
      title: 'Tài khoản',
      align: 'center',
      sorter: (a, b) => Number(!!a.userId) - Number(!!b.userId),
      render: (_, tenant) => (tenant.userId ? <Tag color="green">Đã cấp</Tag> : <Tag color="default">Chưa cấp</Tag>),
    },
    {
      title: '',
      align: 'right',
      render: (_, tenant) => (
        <Space>
          {!tenant.userId && !tenant.anonymizedAt && <Button onClick={() => setAccountTenant(tenant)}>Cấp tài khoản</Button>}
          {!tenant.anonymizedAt && !tenant.currentRoom && (
            <Popconfirm
              title={`Ẩn danh khách "${tenant.fullName}"?`}
              description="Xóa vĩnh viễn CCCD, SĐT, email, ngày sinh, quê quán và khóa tài khoản. Hóa đơn, số tiền đã thu giữ nguyên."
              okText="Ẩn danh"
              cancelText="Hủy"
              okButtonProps={{ danger: true, loading: anonymizeMutation.isPending }}
              onConfirm={() => anonymizeMutation.mutate(tenant.id)}
            >
              <Button>Ẩn danh</Button>
            </Popconfirm>
          )}
          {!tenant.anonymizedAt && (
            <Button aria-label={`Sửa ${tenant.fullName}`} icon={<EditOutlined />} onClick={() => setEditing(tenant)} />
          )}
          <Popconfirm
            title={`Xóa khách thuê "${tenant.fullName}"?`}
            okText="Xóa"
            cancelText="Hủy"
            okButtonProps={{ danger: true, loading: deleteMutation.isPending }}
            onConfirm={() => deleteMutation.mutate(tenant.id)}
          >
            <Button danger aria-label={`Xóa ${tenant.fullName}`} icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div className="page-stack">
      <PageHeading title="Khách thuê" description="Lưu thông tin liên hệ và tạo tài khoản cho khách để họ truy cập cổng khách thuê." />
      <Card>
        <Space wrap style={{ marginBottom: 16 }}>
          <Input.Search
            allowClear
            placeholder="Tìm tên, số điện thoại hoặc phòng"
            value={searchText}
            onChange={(event) => {
              setSearchText(event.target.value);
              if (!event.target.value) setSearchQuery('');
            }}
            onSearch={(value) => setSearchQuery(value.trim())}
            style={{ width: 260 }}
          />
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing('new')}>
            Thêm khách thuê
          </Button>
        </Space>
        {isError && (
          <Alert
            type="error"
            showIcon
            message={getErrorMessage(error)}
            action={
              <Button size="small" onClick={() => void refetch()}>
                Thử lại
              </Button>
            }
            style={{ marginBottom: 16 }}
          />
        )}
        <Table
          rowKey="id"
          columns={columns}
          dataSource={data}
          loading={isLoading}
          scroll={{ x: 900 }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  searchQuery
                    ? `Không tìm thấy khách thuê nào khớp "${searchQuery}"`
                    : 'Chưa có khách thuê nào. Bấm Thêm khách thuê để lưu hồ sơ.'
                }
              />
            ),
          }}
        />

        <TenantFormModal
          open={editing !== null}
          initialValues={editing && editing !== 'new' ? editing : undefined}
          submitting={saveMutation.isPending}
          onCancel={() => setEditing(null)}
          onSubmit={(values) => saveMutation.mutate(values)}
        />

        <CreateAccountModal
          open={accountTenant !== null}
          tenant={accountTenant}
          submitting={accountMutation.isPending}
          onCancel={() => setAccountTenant(null)}
          onSubmit={(credentials) => {
            if (accountTenant) accountMutation.mutate({ tenant: accountTenant, credentials });
          }}
        />
      </Card>
    </div>
  );
}
