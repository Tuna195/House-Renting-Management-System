// Trang Phòng — làm theo mẫu BuildingsPage, thêm phần lọc theo tòa nhà và trạng thái.
// queryKey có kèm bộ lọc (['rooms', buildingId, status]) → đổi bộ lọc là tự gọi lại API,
// còn invalidateQueries(['rooms']) làm mới MỌI danh sách phòng đã cache.
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Empty, Input, Popconfirm, Select, Space, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { buildingsApi } from '../../api/buildings';
import { getErrorMessage } from '../../api/client';
import { roomsApi } from '../../api/rooms';
import { PageHeading } from '../../components/PageHeading';
import type { Room, RoomStatus } from '../../types';
import { formatVND } from '../../utils/format';
import { ROOM_STATUS, ROOM_STATUS_OPTIONS } from '../../utils/status';
import { compareNumber, compareText, matchesKeyword } from '../../utils/table';
import { RoomFormModal, type RoomFormValues } from './RoomFormModal';

export default function RoomsPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();

  // Bộ lọc: undefined = tất cả
  const [buildingId, setBuildingId] = useState<number>();
  const [status, setStatus] = useState<RoomStatus>();
  // Tìm theo tên phòng / người đại diện — lọc ngay trên trình duyệt (số phòng của một chủ nhà không nhiều)
  const [keyword, setKeyword] = useState('');

  // null = modal đóng; 'new' = đang thêm mới; Room = đang sửa phòng đó
  const [editing, setEditing] = useState<Room | 'new' | null>(null);

  // Dùng lại cache ['buildings'] của trang Tòa nhà cho ô chọn tòa nhà
  const {
    data: buildings = [],
    isLoading: loadingBuildings,
    isError: isBuildingsError,
    error: buildingsError,
    refetch: refetchBuildings,
  } = useQuery({ queryKey: ['buildings'], queryFn: buildingsApi.list });
  const {
    data = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['rooms', buildingId, status],
    queryFn: () => roomsApi.list({ buildingId, status }),
  });
  const filtered = useMemo(
    () => data.filter((r) => matchesKeyword(keyword, r.name, r.primaryTenant?.fullName, r.primaryTenant?.phone)),
    [data, keyword],
  );

  // Phòng thay đổi thì số phòng ở trang Tòa nhà cũng đổi → làm mới cả hai
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['rooms'] });
    queryClient.invalidateQueries({ queryKey: ['buildings'] });
  };

  const saveMutation = useMutation({
    mutationFn: (values: RoomFormValues) => {
      if (editing && editing !== 'new') {
        // Không gửi buildingId (không đổi được tòa nhà); chỉ gửi trạng thái khi người dùng đổi nó
        const { buildingId: _, status: newStatus, ...changes } = values;
        const statusChanged = newStatus && newStatus !== editing.status && newStatus !== 'OCCUPIED';
        return roomsApi.update(editing.id, { ...changes, ...(statusChanged && { status: newStatus }) });
      }
      return roomsApi.create(values);
    },
    onSuccess: () => {
      message.success('Đã lưu phòng');
      setEditing(null);
      refresh();
    },
    onError: (error) => message.error(getErrorMessage(error)),
  });

  const deleteMutation = useMutation({
    mutationFn: roomsApi.remove,
    onSuccess: () => {
      message.success('Đã xóa phòng');
      refresh();
    },
    onError: (error) => message.error(getErrorMessage(error)),
  });

  const columns: ColumnsType<Room> = [
    {
      title: 'Phòng',
      dataIndex: 'name',
      sorter: (a, b) => compareText(a.name, b.name), // "P2" trước "P10"
      // Bấm tên phòng → trang chi tiết. Đang xem tất cả tòa nhà thì hiện thêm tên tòa nhà cho dễ phân biệt
      render: (name: string, r) => (
        <>
          <Link to={`/rooms/${r.id}`}>
            <b>{name}</b>
          </Link>
          {!buildingId && r.building && (
            <>
              <br />
              <small>{r.building.name}</small>
            </>
          )}
        </>
      ),
    },
    {
      title: 'Tầng',
      dataIndex: 'floor',
      align: 'center',
      sorter: (a, b) => compareNumber(a.floor, b.floor),
      render: (v: number | null) => v ?? '—',
    },
    {
      title: 'Diện tích',
      dataIndex: 'area',
      align: 'center',
      sorter: (a, b) => compareNumber(a.area, b.area),
      render: (v: number | null) => (v ? `${v} m²` : '—'),
    },
    {
      title: 'Giá thuê',
      dataIndex: 'baseRent',
      sorter: (a, b) => a.baseRent - b.baseRent,
      render: (v: number) => formatVND(v),
    },
    {
      title: 'Tối đa',
      dataIndex: 'maxOccupants',
      align: 'center',
      sorter: (a, b) => a.maxOccupants - b.maxOccupants,
      render: (v: number) => `${v} người`,
    },
    {
      title: 'Người đại diện',
      dataIndex: 'primaryTenant',
      sorter: (a, b) => compareText(a.primaryTenant?.fullName, b.primaryTenant?.fullName),
      render: (_, r) =>
        r.primaryTenant ? (
          <>
            {r.primaryTenant.fullName}
            <br />
            <small>{r.primaryTenant.phone}</small>
          </>
        ) : (
          '—'
        ),
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      sorter: (a, b) => compareText(ROOM_STATUS[a.status].label, ROOM_STATUS[b.status].label),
      render: (s: RoomStatus, r) => (
        <>
          <Tag color={ROOM_STATUS[s].color}>{ROOM_STATUS[s].label}</Tag>
          {r.hasOverdueInvoice && <Tag color="red">Quá hạn</Tag>}
        </>
      ),
    },
    {
      title: '',
      align: 'right',
      render: (_, r) => (
        <Space>
          <Button icon={<EditOutlined />} onClick={() => setEditing(r)} />
          <Popconfirm
            title={`Xóa phòng "${r.name}"?`}
            okText="Xóa"
            cancelText="Hủy"
            okButtonProps={{ danger: true }}
            onConfirm={() => deleteMutation.mutate(r.id)}
          >
            <Button danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div className="page-stack">
      <PageHeading title="Phòng" description="Quản lý phòng theo tòa nhà, xem giá thuê và phòng nào đang trống." />
      <Card
        title="Phòng"
        extra={
          <Space wrap>
            <Input.Search
              allowClear
              placeholder="Tìm phòng hoặc người đại diện"
              style={{ width: 240 }}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
            <Select
              allowClear
              placeholder="Tất cả tòa nhà"
              style={{ minWidth: 180 }}
              value={buildingId}
              onChange={setBuildingId}
              options={buildings.map((b) => ({ value: b.id, label: b.name }))}
            />
            <Select
              allowClear
              placeholder="Mọi trạng thái"
              style={{ minWidth: 140 }}
              value={status}
              onChange={setStatus}
              options={ROOM_STATUS_OPTIONS}
            />
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => setEditing('new')}
              disabled={buildings.length === 0}
              title={buildings.length === 0 ? 'Hãy tạo tòa nhà trước' : undefined}
            >
              Thêm phòng
            </Button>
          </Space>
        }
      >
        {(isError || isBuildingsError) && (
          <Alert
            type="error"
            showIcon
            title={getErrorMessage(error ?? buildingsError)}
            action={
              <Button
                size="small"
                onClick={() => {
                  void refetch();
                  void refetchBuildings();
                }}
              >
                Thử lại
              </Button>
            }
            style={{ marginBottom: 16 }}
          />
        )}
        <Table
          rowKey="id"
          columns={columns}
          dataSource={filtered}
          loading={isLoading || loadingBuildings}
          scroll={{ x: 900 }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  buildings.length === 0
                    ? 'Chưa có tòa nhà nào. Hãy tạo tòa nhà trước khi thêm phòng.'
                    : keyword || buildingId || status
                      ? `Không tìm thấy phòng nào khớp với bộ lọc hiện tại`
                      : 'Chưa có phòng nào. Bấm Thêm phòng để bắt đầu.'
                }
              />
            ),
          }}
        />

        <RoomFormModal
          open={editing !== null}
          initialValues={editing && editing !== 'new' ? editing : undefined}
          defaultBuildingId={buildingId}
          buildings={buildings}
          submitting={saveMutation.isPending}
          onCancel={() => setEditing(null)}
          onSubmit={(values) => saveMutation.mutate(values)}
        />
      </Card>
    </div>
  );
}
