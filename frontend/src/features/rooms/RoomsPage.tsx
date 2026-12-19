import { AppstoreOutlined, BarsOutlined, DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Empty, Input, Popconfirm, Segmented, Select, Skeleton, Space, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { buildingsApi } from '../../api/buildings';
import { getErrorMessage } from '../../api/client';
import { roomsApi } from '../../api/rooms';
import { PageHeading } from '../../components/PageHeading';
import type { Room, RoomStatus } from '../../types';
import { formatVND } from '../../utils/format';
import { ROOM_STATUS, ROOM_STATUS_OPTIONS } from '../../utils/status';
import { compareNumber, compareText, matchesKeyword } from '../../utils/table';
import { RoomFormModal, type RoomFormValues } from './RoomFormModal';
import { RoomMap, RoomMapLegend } from './RoomMap';
import { billingSearch } from '../../utils/billingSearch';

export function RoomMapRedirect() {
  const { search, hash } = useLocation();
  const params = new URLSearchParams(search);
  params.delete('view');
  return <Navigate replace to={{ pathname: '/rooms', search: params.toString(), hash }} />;
}

export default function RoomsPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();

  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get('view') === 'list' ? 'list' : 'map';
  const roomListSearch = searchParams.toString();
  const [status, setStatus] = useState<RoomStatus>();
  const roomStatus = view === 'list' ? status : undefined;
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
  const requestedBuilding = Number(searchParams.get('buildingId'));
  const buildingId = buildings.find(({ id }) => id === requestedBuilding)?.id
    ?? (view === 'map' ? buildings[0]?.id : undefined);
  const building = buildings.find(({ id }) => id === buildingId);
  const canFetchRooms = !loadingBuildings && !isBuildingsError && buildings.length > 0 && (view === 'list' || buildingId !== undefined);
  const {
    data = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['rooms', buildingId, roomStatus],
    queryFn: () => roomsApi.list({ buildingId, status: roomStatus }),
    enabled: canFetchRooms,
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
          <Link to={`/rooms/${r.id}`} state={{ roomListSearch }}>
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
          <Button aria-label={`Sửa phòng ${r.name}`} icon={<EditOutlined />} onClick={() => setEditing(r)} />
          <Popconfirm
            title={`Xóa phòng "${r.name}"?`}
            okText="Xóa"
            cancelText="Hủy"
            okButtonProps={{ danger: true }}
            onConfirm={() => deleteMutation.mutate(r.id)}
          >
            <Button danger aria-label={`Xóa phòng ${r.name}`} icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div className="page-stack">
      <PageHeading title="Phòng" description={building
        ? `${building.name} · ${building.address} · Điện ${(building.electricityTiers?.length ?? 0) > 1 ? 'theo bậc' : `${formatVND(building.electricityPrice)}/kWh`} · Nước ${formatVND(building.waterPrice)}/${building.waterBillingType === 'PER_M3' ? 'm³' : 'người'} · Hạn đóng ngày ${building.invoiceDueDay}`
        : undefined}>
        {building && <Link className="page-action-link"
          to={{ pathname: '/buildings', search: billingSearch({ buildingId }).toString() }}>
          Cài đặt tòa nhà
        </Link>}
        <Button
          type="primary"
          icon={<PlusOutlined aria-hidden />}
          onClick={() => setEditing('new')}
          disabled={buildings.length === 0}
          title={buildings.length === 0 ? 'Hãy tạo tòa nhà trước' : undefined}
        >
          Thêm phòng
        </Button>
      </PageHeading>
      <div className="rooms-toolbar">
          <Select
            aria-label="Tòa nhà"
            allowClear={view === 'list'}
            placeholder={view === 'list' ? 'Tất cả tòa nhà' : 'Chọn tòa nhà'}
            loading={loadingBuildings}
            value={buildingId}
            onChange={(id: number | undefined) => setSearchParams((current) => {
              const params = new URLSearchParams(current);
              if (id === undefined) params.delete('buildingId');
              else params.set('buildingId', String(id));
              return params;
            })}
            options={buildings.map(({ id, name, _count }) => ({ value: id, label: _count ? `${name} (${_count.rooms} phòng)` : name }))}
            className="rooms-building-select"
          />
          <Segmented
            aria-label="Cách xem phòng"
            value={view}
            options={[
              { value: 'map', label: 'Sơ đồ', icon: <AppstoreOutlined aria-hidden /> },
              { value: 'list', label: 'Danh sách', icon: <BarsOutlined aria-hidden /> },
            ]}
            onChange={(nextView) => setSearchParams((current) => {
              const params = new URLSearchParams(current);
              if (nextView === 'list') {
                params.set('view', 'list');
                if (buildingId !== undefined) params.set('buildingId', String(buildingId));
              } else {
                params.delete('view');
              }
              return params;
            })}
          />
          <Input
            allowClear
            aria-label="Tìm phòng hoặc khách thuê"
            placeholder="Tìm phòng hoặc khách thuê"
            className="rooms-search"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          {view === 'list' ? (
            <Space wrap className="rooms-list-filters">
              <Select
                allowClear
                aria-label="Trạng thái phòng"
                placeholder="Mọi trạng thái"
                style={{ minWidth: 140 }}
                value={status}
                onChange={setStatus}
                options={ROOM_STATUS_OPTIONS}
              />
            </Space>
          ) : data.length > 0 ? <RoomMapLegend rooms={data} /> : null}
        </div>
        {isError || isBuildingsError ? (
          <Alert
            type="error"
            showIcon
            title={getErrorMessage(error ?? buildingsError)}
            action={
              <Button
                size="small"
                onClick={() => {
                  if (isBuildingsError) void refetchBuildings();
                  else void refetch();
                }}
              >
                Thử lại
              </Button>
            }
          />
        ) : loadingBuildings || isLoading ? (
          <Skeleton active paragraph={{ rows: 5 }} />
        ) : !buildings.length ? (
          <Empty description="Chưa có tòa nhà nào.">
            <Link className="page-action-link page-action-link--primary" to="/buildings">Thêm tòa nhà</Link>
          </Empty>
        ) : view === 'map' ? (
          filtered.length ? <RoomMap rooms={filtered} roomListSearch={roomListSearch} /> : (
            <Card><Empty description={keyword ? 'Không tìm thấy phòng phù hợp.' : 'Tòa nhà này chưa có phòng nào.'}>
              {!keyword && <Button type="primary" onClick={() => setEditing('new')}>Thêm phòng</Button>}
            </Empty></Card>
          )
        ) : (
          <Card className="ledger-room-list"><Table
            rowKey="id"
            columns={columns}
            dataSource={filtered}
            scroll={{ x: 900 }}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={keyword || buildingId || status
                    ? 'Không tìm thấy phòng nào khớp với bộ lọc hiện tại'
                    : 'Chưa có phòng nào. Bấm Thêm phòng để bắt đầu.'}
                />
              ),
            }}
          /></Card>
        )}

        <RoomFormModal
          open={editing !== null}
          initialValues={editing && editing !== 'new' ? editing : undefined}
          defaultBuildingId={buildingId}
          buildings={buildings}
          submitting={saveMutation.isPending}
          onCancel={() => setEditing(null)}
          onSubmit={(values) => saveMutation.mutate(values)}
        />
    </div>
  );
}
