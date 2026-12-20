import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Empty, Grid, Input, List, Popconfirm, Select, Space, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { buildingsApi } from '../../api/buildings';
import { contractsApi } from '../../api/contracts';
import { getErrorMessage } from '../../api/client';
import { PageHeading } from '../../components/PageHeading';
import { FloorSelect, floorLabel, parseFloor, RoomSelect } from '../../components/RoomPickers';
import type { ContractEndInput, ContractInput, ContractListRow, ContractStatus } from '../../types';
import { formatDate, formatVND } from '../../utils/format';
import { CONTRACT_STATUS, CONTRACT_STATUS_OPTIONS } from '../../utils/status';
import { ContractFormModal } from './ContractFormModal';
import { EndContractModal } from './EndContractModal';

const QUERY_KEY = ['contracts'];


const PAGE_SIZES = [5, 10];

function positiveInt(value: string | null) {
  return value && /^[1-9][0-9]{0,9}$/.test(value) && Number(value) <= 2_147_483_647 ? Number(value) : undefined;
}

export default function ContractsPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const screens = Grid.useBreakpoint();
  const [formOpen, setFormOpen] = useState(false);
  const [search, setSearch] = useSearchParams();
  const buildingId = positiveInt(search.get('buildingId'));
  const floor = buildingId === undefined ? undefined : parseFloor(search.get('floor'));
  const roomId = buildingId === undefined ? undefined : positiveInt(search.get('roomId'));
  const status = Object.keys(CONTRACT_STATUS).find((key) => key === search.get('status')) as ContractStatus | undefined;
  const q = search.get('q')?.trim().slice(0, 100) || undefined;
  const page = positiveInt(search.get('page')) ?? 1;
  const pageSize = search.get('pageSize') === '5' ? 5 : 10;
  const filters = { buildingId, floor, roomId, status, q, page, pageSize };

  // Đổi bộ lọc nào cũng quay về trang 1; giá trị rỗng thì xóa khỏi URL.
  function changeFilters(values: Record<string, string | number | undefined>) {
    setSearch((previous) => {
      const next = new URLSearchParams(previous);
      next.delete('page');
      for (const [key, value] of Object.entries(values)) {
        if (value === undefined || value === '') next.delete(key);
        else next.set(key, String(value));
      }
      return next;
    }, { replace: true });
  }

  const buildings = useQuery({ queryKey: ['buildings'], queryFn: buildingsApi.list });
  const { data, isFetching, isError, error, refetch } = useQuery({
    queryKey: [...QUERY_KEY, 'list', filters],
    queryFn: ({ signal }) => contractsApi.list(filters, signal),
    placeholderData: keepPreviousData,
  });
  const expiringQuery = useQuery({
    queryKey: [...QUERY_KEY, 'expiring'],
    // shortcut: chỉ hiện 50 hợp đồng sắp hết hạn đầu tiên, tiêu đề vẫn đếm đủ; cần thêm phân trang nếu thường xuyên vượt 50.
    queryFn: ({ signal }) => contractsApi.list({ expiringWithinDays: 30, pageSize: 50 }, signal),
  });

  const createMutation = useMutation({
    mutationFn: (values: ContractInput) => contractsApi.create(values),
    onSuccess: () => {
      message.success('Đã tạo hợp đồng');
      setFormOpen(false);
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ['rooms'] });
    },
    onError: (mutationError) => message.error(getErrorMessage(mutationError)),
  });

  const deleteMutation = useMutation({
    mutationFn: contractsApi.remove,
    onSuccess: () => {
      message.success('Đã xóa hợp đồng');
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ['rooms'] });
    },
    onError: (mutationError) => message.error(getErrorMessage(mutationError)),
  });

  const [ending, setEnding] = useState<ContractListRow | null>(null);
  const endMutation = useMutation({
    mutationFn: ({ id, values }: { id: number; values: ContractEndInput }) => contractsApi.end(id, values),
    onSuccess: () => {
      message.success('Đã kết thúc hợp đồng');
      setEnding(null);
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ['rooms'] });
      queryClient.invalidateQueries({ queryKey: ['meter-readings'] });
    },
    onError: (mutationError) => message.error(getErrorMessage(mutationError)),
  });

  const rows = data?.rows ?? [];
  const actions = (contract: ContractListRow) => (
    <Space wrap>
      {contract.status === 'ACTIVE' && <Button onClick={() => setEnding(contract)}>Kết thúc</Button>}
      <Popconfirm
        title="Xóa hợp đồng này?"
        description="Hành động này không thể hoàn tác."
        okText="Xóa"
        cancelText="Hủy"
        okButtonProps={{ danger: true, loading: deleteMutation.isPending }}
        onConfirm={() => deleteMutation.mutate(contract.id)}
      >
        <Button danger aria-label={`Xóa hợp đồng phòng ${contract.roomName}`} icon={<DeleteOutlined />} />
      </Popconfirm>
    </Space>
  );
  const statusTag = (value: ContractStatus) => <Tag color={CONTRACT_STATUS[value].color}>{CONTRACT_STATUS[value].label}</Tag>;
  const endLabel = (date: string | null) => (date ? formatDate(date) : 'Không thời hạn');

  // Bảng rộng (lg): đủ cột. Màn nhỏ: ô Phòng gồm tên, khách thuê, trạng thái và thời hạn.
  const columns: ColumnsType<ContractListRow> = [
    {
      title: 'Phòng',
      render: (_, contract) => (
        <div className="invoice-cell-identity">
          <Link to={`/contracts/${contract.id}`} className="table-room-name">{contract.roomName}</Link>
          {!screens.lg && <>
            <div>{contract.tenantName ?? '—'}</div>
            <div>{statusTag(contract.status)}</div>
          </>}
          <div className="invoice-cell-note">{contract.buildingName} · {floorLabel(contract.floor)}</div>
          {!screens.lg && <div className="invoice-cell-note money-num">
            {formatDate(contract.startDate)} → {endLabel(contract.endDate)} · {formatVND(contract.rentPrice)}
          </div>}
        </div>
      ),
    },
    {
      title: 'Khách thuê',
      responsive: ['lg'],
      className: 'invoice-cell-identity',
      render: (_, contract) => (
        <>
          <div>{contract.tenantName ?? '—'}</div>
          {contract.tenantPhone && <div className="invoice-cell-note">{contract.tenantPhone}</div>}
        </>
      ),
    },
    { title: 'Trạng thái', responsive: ['lg'], width: 140, align: 'center', dataIndex: 'status', render: statusTag },
    { title: 'Bắt đầu', responsive: ['lg'], width: 110, align: 'center', className: 'money-num', dataIndex: 'startDate', render: formatDate },
    { title: 'Kết thúc', responsive: ['lg'], width: 130, align: 'center', className: 'money-num', dataIndex: 'endDate', render: endLabel },
    { title: 'Giá thuê', responsive: ['lg'], width: 140, align: 'right', className: 'money-num', dataIndex: 'rentPrice', render: formatVND },
    { title: <span className="sr-only">Thao tác</span>, width: screens.lg ? 150 : 104, align: 'right', render: (_, contract) => actions(contract) },
  ];

  return (
    <div className="page-stack">
      <PageHeading title="Hợp đồng" description="Gắn người thuê với phòng, ghi thời hạn thuê, tiền cọc và các dịch vụ tính vào hóa đơn." />
      <Card title={`Sắp hết hạn trong 30 ngày (${expiringQuery.data?.total ?? 0})`}>
        {expiringQuery.isError && (
          <Alert type="error" showIcon message={getErrorMessage(expiringQuery.error)} style={{ marginBottom: 16 }} />
        )}
        <List
          loading={expiringQuery.isLoading}
          dataSource={expiringQuery.data?.rows ?? []}
          locale={{ emptyText: 'Không có hợp đồng sắp hết hạn.' }}
          renderItem={(contract) => (
            <List.Item>
              <List.Item.Meta
                title={<Link to={`/contracts/${contract.id}`}>{contract.roomName} — {contract.buildingName}</Link>}
                description={`Người đại diện: ${contract.tenantName ?? '—'} · Hết hạn: ${contract.endDate ? formatDate(contract.endDate) : '—'}`}
              />
            </List.Item>
          )}
        />
      </Card>
      <Card>
        <div className="page-stack">
          <div className="invoice-toolbar">
            <div className="invoice-building-control">
              <label htmlFor="contract-building">Tòa nhà</label>
              <Select id="contract-building" aria-label="Tòa nhà" placeholder="Tất cả tòa nhà" allowClear
                showSearch={{ optionFilterProp: 'label' }} value={buildingId} loading={buildings.isLoading}
                options={buildings.data?.map(({ id, name }) => ({ value: id, label: name }))}
                onChange={(value?: number) => changeFilters({ buildingId: value, floor: undefined, roomId: undefined })} />
            </div>
            <div className="invoice-building-control invoice-floor-control">
              <label htmlFor="contract-floor">Tầng</label>
              <FloorSelect id="contract-floor" buildingId={buildingId} value={floor}
                onChange={(next) => changeFilters({ floor: next, roomId: undefined })} />
            </div>
            <div className="invoice-building-control">
              <label htmlFor="contract-room">Phòng</label>
              <RoomSelect id="contract-room" buildingId={buildingId} floor={floor} value={roomId} placeholder="Tất cả phòng"
                onChange={(next) => changeFilters({ roomId: next })} />
            </div>
            <div className="invoice-building-control">
              <label htmlFor="contract-status">Trạng thái</label>
              <Select id="contract-status" aria-label="Trạng thái" allowClear placeholder="Mọi trạng thái" value={status}
                onChange={(value?: ContractStatus) => changeFilters({ status: value })}
                options={CONTRACT_STATUS_OPTIONS} />
            </div>
            <div className="invoice-building-control">
              <label htmlFor="contract-search">Khách thuê</label>
              <Input.Search id="contract-search" key={q} allowClear defaultValue={q} maxLength={100}
                placeholder="Tên hoặc số điện thoại" onSearch={(value) => changeFilters({ q: value.trim() })} />
            </div>
            <div className="invoice-bulk-control">
              <Button type="primary" icon={<PlusOutlined />} onClick={() => setFormOpen(true)}>
                Thêm hợp đồng
              </Button>
            </div>
          </div>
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
            />
          )}
          <Table rowKey="id" size="small" tableLayout="fixed" className="data-table" columns={columns} dataSource={rows}
            loading={isFetching}
            locale={{ emptyText: (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={buildingId || status || q
                ? 'Không tìm thấy hợp đồng nào khớp với bộ lọc'
                : 'Chưa có hợp đồng nào. Bấm Thêm hợp đồng để xếp khách vào phòng.'} />
            ) }}
            pagination={{
              current: page, pageSize, total: data?.total ?? 0,
              pageSizeOptions: PAGE_SIZES, showSizeChanger: true, hideOnSinglePage: (data?.total ?? 0) <= PAGE_SIZES[0],
              showTotal: (total, [start, end]) => `Hiển thị ${start}–${end} / ${total} hợp đồng`,
              onChange: (next, size) => changeFilters({ page: size === pageSize ? next : undefined, pageSize: size }),
            }} />
        </div>
        <ContractFormModal
          open={formOpen}
          submitting={createMutation.isPending}
          onCancel={() => setFormOpen(false)}
          onSubmit={(values) => createMutation.mutate({ ...values, endDate: values.endDate ?? undefined })}
        />
        <EndContractModal
          contract={ending && { id: ending.id, roomName: ending.roomName, startDate: ending.startDate }}
          submitting={endMutation.isPending}
          onCancel={() => setEnding(null)}
          onSubmit={(id, values) => endMutation.mutate({ id, values })}
        />
      </Card>
    </div>
  );
}
