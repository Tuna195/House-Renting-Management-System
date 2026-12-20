import { ArrowLeftOutlined, EditOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Descriptions, Result, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getErrorMessage } from '../../api/client';
import { contractsApi } from '../../api/contracts';
import { ContractFormModal, type ContractFormSubmit } from './ContractFormModal';
import { EndContractModal } from './EndContractModal';
import { ContractHistory } from '../../components/ContractHistory';
import type { ContractEndInput, ContractUpdateInput } from '../../types';
import { formatDate, formatVND } from '../../utils/format';
import { CONTRACT_STATUS, SERVICE_UNIT } from '../../utils/status';

/** "Điện 1.250 kWh · Nước 80 m³" hoặc "Chưa ghi". */
function handover(electric?: number | null, water?: number | null) {
  const parts = [
    electric != null && `Điện ${electric.toLocaleString('vi-VN')} kWh`,
    water != null && `Nước ${water.toLocaleString('vi-VN')} m³`,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Chưa ghi';
}

export default function ContractDetailPage() {
  const id = Number(useParams().id);
  const validId = /^[1-9]\d{0,9}$/.test(useParams().id ?? '') && id <= 2_147_483_647;
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const { data: contract, isPending, isError, error } = useQuery({
    queryKey: ['contracts', 'detail', id],
    queryFn: () => contractsApi.get(id),
    enabled: validId,
    retry: false,
  });
  const history = useQuery({
    queryKey: ['contracts', 'history', id],
    queryFn: () => contractsApi.history(id),
    enabled: validId,
  });

  const updateMutation = useMutation({
    mutationFn: (input: ContractFormSubmit) => {
      const { roomId: _roomId, reason = '', ...update } = input;
      return contractsApi.update(id, { ...update, reason } satisfies ContractUpdateInput);
    },
    onSuccess: async () => {
      message.success('Đã cập nhật hợp đồng');
      setEditOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['contracts'] }),
        queryClient.invalidateQueries({ queryKey: ['rooms'] }),
      ]);
    },
    onError: (mutationError) => message.error(getErrorMessage(mutationError)),
  });

  const endMutation = useMutation({
    mutationFn: (values: ContractEndInput) => contractsApi.end(id, values),
    onSuccess: async () => {
      message.success('Đã kết thúc hợp đồng');
      setEndOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['contracts'] }),
        queryClient.invalidateQueries({ queryKey: ['rooms'] }),
        queryClient.invalidateQueries({ queryKey: ['meter-readings'] }),
      ]);
    },
    onError: (mutationError) => message.error(getErrorMessage(mutationError)),
  });

  if (!validId || (isError && !contract)) {
    return (
      <Result
        status="404"
        title="Không tìm thấy hợp đồng"
        subTitle={isError ? getErrorMessage(error) : 'Đường dẫn không hợp lệ'}
        extra={<Link to="/contracts">Về danh sách hợp đồng</Link>}
      />
    );
  }

  if (isPending || !contract) return <Card loading />;

  const tenants = contract.tenants ?? [];
  const services = contract.services ?? [];
  const statusDisplay = CONTRACT_STATUS[contract.status];

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Link to="/contracts"><ArrowLeftOutlined /> Quay về danh sách hợp đồng</Link>
      <Card
        title={`Hợp đồng phòng ${contract.room?.name ?? `#${contract.roomId}`}`}
        extra={contract.status === 'ACTIVE' && (
          <Space wrap>
            <Button icon={<EditOutlined />} onClick={() => setEditOpen(true)}>Chỉnh sửa</Button>
            <Button onClick={() => setEndOpen(true)}>Kết thúc</Button>
          </Space>
        )}
      >
        <Descriptions column={{ xs: 1, sm: 2 }} size="small" bordered>
          <Descriptions.Item label="Tòa nhà">{contract.room?.building?.name ?? '—'}</Descriptions.Item>
          <Descriptions.Item label="Trạng thái"><Tag color={statusDisplay.color}>{statusDisplay.label}</Tag></Descriptions.Item>
          <Descriptions.Item label="Ngày bắt đầu">{formatDate(contract.startDate)}</Descriptions.Item>
          <Descriptions.Item label="Ngày kết thúc">{contract.endDate ? formatDate(contract.endDate) : 'Không thời hạn'}</Descriptions.Item>
          <Descriptions.Item label="Giá thuê">{formatVND(contract.rentPrice)}</Descriptions.Item>
          <Descriptions.Item label="Tiền cọc">{formatVND(contract.deposit)}</Descriptions.Item>
          <Descriptions.Item label="Chỉ số lúc nhận phòng">{handover(contract.moveInElectric, contract.moveInWater)}</Descriptions.Item>
          <Descriptions.Item label="Chỉ số lúc trả phòng">{handover(contract.moveOutElectric, contract.moveOutWater)}</Descriptions.Item>
          <Descriptions.Item label="Người ở" span={2}>
            <Space direction="vertical">
              {tenants.map(({ tenantId, tenant, isPrimary }) => (
                <span key={tenantId}>
                  {tenant?.fullName ?? `Khách thuê #${tenantId}`} {tenant?.phone && `· ${tenant.phone}`}
                  {isPrimary && <Tag color="blue">Người đại diện</Tag>}
                </span>
              ))}
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label="Dịch vụ" span={2}>
            {services.length ? (
              <Space size={[4, 6]} wrap>
                {services.map(({ serviceId, service, quantity }) => service && (
                  <Tag key={serviceId} style={{ marginInlineEnd: 0 }}>
                    {service.name}: {formatVND(service.price)}{SERVICE_UNIT[service.unit].suffix}
                    {service.unit === 'PER_QUANTITY' && ` × ${quantity}`}
                  </Tag>
                ))}
              </Space>
            ) : 'Không có dịch vụ'}
          </Descriptions.Item>
        </Descriptions>
        {isError && <Alert type="error" message={getErrorMessage(error)} style={{ marginTop: 16 }} />}
        <Typography.Text type="secondary">Mã hợp đồng: {contract.id}</Typography.Text>
      </Card>
      <ContractHistory
        entries={history.data}
        loading={history.isPending}
        error={history.isError ? history.error : undefined}
        description="Nhật ký chỉ được thêm, không sửa hay xóa được. Khách thuê cũng xem được nội dung này trong cổng khách thuê."
      />
      <EndContractModal
        contract={endOpen ? {
          id: contract.id, roomName: contract.room?.name ?? `#${contract.roomId}`, startDate: contract.startDate,
          moveInElectric: contract.moveInElectric, moveInWater: contract.moveInWater,
        } : null}
        submitting={endMutation.isPending}
        onCancel={() => setEndOpen(false)}
        onSubmit={(_, values) => endMutation.mutate(values)}
      />
      <ContractFormModal
        open={editOpen}
        submitting={updateMutation.isPending}
        contract={contract}
        onCancel={() => setEditOpen(false)}
        onSubmit={(values) => updateMutation.mutate(values)}
      />
    </Space>
  );
}
