// ⭐ TRANG MẪU — Danh sách + thêm/sửa/xóa. Các trang Phòng, Khách thuê, Dịch vụ... làm theo mẫu này.
//
// Luồng dữ liệu:
//   useQuery     → gọi API lấy danh sách, tự lo trạng thái loading/lỗi và cache
//   useMutation  → gọi API thêm/sửa/xóa; xong thì invalidateQueries để danh sách tự tải lại
import { DeleteOutlined, EditOutlined, PlusOutlined, SettingOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Empty, Grid, Popconfirm, Skeleton, Space, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { buildingsApi } from '../../api/buildings';
import { getErrorMessage } from '../../api/client';
import { PageHeading } from '../../components/PageHeading';
import type { Building, BuildingInput, UtilityPricingInput } from '../../types';
import { billingSearch, readBillingSearch } from '../../utils/billingSearch';
import { formatVND } from '../../utils/format';
import { BuildingFormModal } from './BuildingFormModal';
import { UtilityPricingDrawer } from './UtilityPricingDrawer';
import { electricityRangeLabel, summarizeElectricityPricing } from './utilityPricing.utils';

const QUERY_KEY = ['buildings'];

function renderElectricityPrice(building: Building) {
  const summary = summarizeElectricityPricing(building);
  if (summary.mode === 'tiered') {
    const details = summary.tiers.map(({ upTo, price }, index) => (
      <div key={upTo ?? 'unlimited'}>
        Bậc {index + 1} · {electricityRangeLabel(index, summary.tiers[index - 1]?.upTo ?? 0, upTo)} · {formatVND(price)}/kWh
      </div>
    ));
    return <Tooltip title={details} trigger={['hover', 'focus']}><span tabIndex={0}><Tag color="blue">{summary.label}</Tag></span></Tooltip>;
  }
  if (summary.mode === 'missing') {
    return <Space wrap>{summary.label}<Tag color="orange">{summary.warning}</Tag></Space>;
  }
  return summary.label;
}

function renderWaterPrice(building: Building) {
  return `${formatVND(building.waterPrice)}/${building.waterBillingType === 'PER_M3' ? 'm³' : 'người/tháng'}`;
}

export default function BuildingsPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const screens = Grid.useBreakpoint();
  const [search, setSearch] = useSearchParams();
  const { buildingId } = readBillingSearch(search);

  // null = modal đóng; 'new' = đang thêm mới; Building = đang sửa tòa nhà đó
  const [editing, setEditing] = useState<Building | 'new' | null>(null);
  const { data = [], isLoading, isError, error, refetch } = useQuery({ queryKey: QUERY_KEY, queryFn: buildingsApi.list });
  const pricingBuilding = data.find(({ id }) => id === buildingId) ?? null;
  const editingBuilding = editing && editing !== 'new' ? editing : null;
  const editingHasBank = Boolean(editingBuilding?.bankBin && editingBuilding?.bankAccountNo && editingBuilding?.bankAccountName);
  const openInvoicesQuery = useQuery({
    queryKey: ['buildings', editingBuilding?.id, 'open-invoices-count'],
    queryFn: () => buildingsApi.openInvoicesCount(editingBuilding!.id),
    enabled: Boolean(editingBuilding && editingHasBank),
  });

  function setPricingBuilding(id?: number) {
    setSearch(billingSearch({ buildingId: id }), { replace: true });
  }

  const saveMutation = useMutation({
    mutationFn: (values: BuildingInput) => {
      if (!editing || editing === 'new') return buildingsApi.create(values);
      const { mode } = summarizeElectricityPricing(editing);
      if (mode === 'missing' || (mode === 'flat' && values.electricityPrice !== editing.electricityPrice)) {
        return buildingsApi.update(editing.id, {
          ...values,
          electricityTiers: [{ upTo: null, price: values.electricityPrice }],
        });
      }
      return buildingsApi.update(editing.id, values);
    },
    onSuccess: () => {
      message.success('Đã lưu tòa nhà');
      setEditing(null);
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (error) => message.error(getErrorMessage(error)),
  });

  const deleteMutation = useMutation({
    mutationFn: buildingsApi.remove,
    onSuccess: () => {
      message.success('Đã xóa tòa nhà');
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (error) => message.error(getErrorMessage(error)),
  });

  const pricingMutation = useMutation({
    mutationFn: ({ id, values }: { id: number; values: UtilityPricingInput }) => buildingsApi.updatePricing(id, values),
    onSuccess: () => {
      message.success('Đã lưu bảng giá điện nước');
      setPricingBuilding();
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (error) => message.error(getErrorMessage(error)),
  });

  function renderActions(building: Building, wrap = false) {
    return (
      <Space size="small" wrap={wrap}>
        <Button icon={<SettingOutlined aria-hidden />} onClick={() => setPricingBuilding(building.id)}>
          Tùy chỉnh giá điện nước
        </Button>
        <Button icon={<EditOutlined />} aria-label={`Sửa ${building.name}`} onClick={() => setEditing(building)} />
        <Popconfirm title={`Xóa tòa nhà "${building.name}"?`} okText="Xóa" cancelText="Hủy" okButtonProps={{ danger: true }}
          onConfirm={() => deleteMutation.mutate(building.id)}>
          <Button danger icon={<DeleteOutlined />} aria-label={`Xóa ${building.name}`} />
        </Popconfirm>
      </Space>
    );
  }

  const columns: ColumnsType<Building> = [
    {
      title: 'Tên tòa nhà',
      dataIndex: 'name',
      render: (name: string, b) => (
        <div>
          <Typography.Text strong>{name}</Typography.Text>
          <div><Typography.Text type="secondary">{b.address}</Typography.Text></div>
        </div>
      ),
    },
    { title: 'Số phòng', align: 'center', width: 100, render: (_, b) => b._count?.rooms ?? 0 },
    { title: 'Giá điện', render: (_, building) => renderElectricityPrice(building) },
    { title: 'Giá nước', render: (_, building) => renderWaterPrice(building) },
    { title: 'Hạn đóng', dataIndex: 'invoiceDueDay', align: 'center', width: 105, render: (d: number) => `Ngày ${d}` },
    {
      title: '',
      align: 'right',
      width: 280,
      render: (_, building) => renderActions(building, false),
    },
  ];

  return (
    <div className="page-stack">
      <PageHeading title="Tòa nhà" description="Quản lý thông tin tòa nhà, đặt giá điện nước cho các phòng và chọn ngày đến hạn thanh toán.">
        <Link to="/services" className="page-action-link">Dịch vụ</Link>
        <Button type="primary" icon={<PlusOutlined aria-hidden />} onClick={() => setEditing('new')}>
          Thêm tòa nhà
        </Button>
      </PageHeading>
      {isError ? (
        <Alert type="error" title={getErrorMessage(error)} action={<Button onClick={() => void refetch()}>Thử lại</Button>} />
      ) : isLoading ? (
        <Card><Skeleton active /></Card>
      ) : !data.length ? (
        <Card><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có tòa nhà. Bấm Thêm tòa nhà để bắt đầu." /></Card>
      ) : screens.lg === false ? (
        <div className="building-list">
          {data.map((building) => (
            <Card key={building.id} size="small" title={building.name} actions={[<div key="actions" className="building-card-actions">{renderActions(building, true)}</div>]}>
              <div className="building-card-details">
                <Typography.Text type="secondary">{building.address}</Typography.Text>
                <div>{building._count?.rooms ?? 0} phòng · Hạn đóng ngày {building.invoiceDueDay}</div>
                <div><b>Giá điện</b> {renderElectricityPrice(building)}</div>
                <div><b>Giá nước</b> {renderWaterPrice(building)}</div>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <Card>
          <Table rowKey="id" columns={columns} dataSource={data} scroll={{ x: 860 }} />
        </Card>
      )}

      <BuildingFormModal
        open={editing !== null}
        initialValues={editingBuilding ?? undefined}
        openInvoiceCount={openInvoicesQuery.data?.count ?? 0}
        submitting={saveMutation.isPending}
        onCancel={() => setEditing(null)}
        onSubmit={(values) => saveMutation.mutate(values)}
      />
      <UtilityPricingDrawer
        building={pricingBuilding}
        submitting={pricingMutation.isPending}
        onClose={() => setPricingBuilding()}
        onSubmit={(id, values) => pricingMutation.mutate({ id, values })}
      />
    </div>
  );
}
