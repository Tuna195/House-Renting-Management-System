import { Alert, Checkbox, DatePicker, Form, Input, InputNumber, Radio, Select, Space, Typography, Modal } from 'antd';
import { useQuery } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { buildingsApi } from '../../api/buildings';
import type { FloorFilter, RoomOption } from '../../api/rooms';
import { FloorSelect, RoomSelect } from '../../components/RoomPickers';
import { servicesApi } from '../../api/services';
import { tenantsApi } from '../../api/tenants';
import type { ContractDetail, ContractInput, Service, Tenant } from '../../types';
import { getErrorMessage } from '../../api/client';
import { formatVND } from '../../utils/format';

interface ContractFormValues {
  roomId: number;
  startDate: Dayjs;
  endDate?: Dayjs | null;
  rentPrice: number;
  deposit: number;
  tenantIds: number[];
  primaryTenantId: number;
  selectedServiceIds?: number[];
  serviceQuantities?: Record<number, number | null>;
  moveInElectric?: number | null;
  moveInWater?: number | null;
  reason?: string;
}

export type ContractFormSubmit = Omit<ContractInput, 'endDate'> & { endDate?: string | null; reason?: string };

interface Props {
  open: boolean;
  submitting: boolean;
  contract?: ContractDetail;
  onCancel: () => void;
  onSubmit: (values: ContractFormSubmit) => void;
}

const EMPTY_TENANT_IDS: number[] = [];
const MAX_DB_INT = 2_147_483_647;

const SERVICE_UNIT_LABEL: Record<Service['unit'], string> = {
  PER_ROOM: 'Phòng',
  PER_PERSON: 'Người',
  PER_QUANTITY: 'Số lượng',
};

export function ContractFormModal({ open, submitting, contract, onCancel, onSubmit }: Props) {
  const [form] = Form.useForm<ContractFormValues>();
  const roomId = Form.useWatch('roomId', form);
  const tenantIds = Form.useWatch('tenantIds', form) ?? EMPTY_TENANT_IDS;
  const selectedServiceIds = Form.useWatch('selectedServiceIds', form) ?? [];

  // Chọn phòng khi tạo mới: Tòa nhà → Tầng → Phòng trống (sửa hợp đồng không cho đổi phòng).
  const [buildingId, setBuildingId] = useState<number>();
  const [floor, setFloor] = useState<FloorFilter>();
  const [pickedRoom, setPickedRoom] = useState<RoomOption>();
  const buildingsQuery = useQuery({ queryKey: ['buildings'], queryFn: buildingsApi.list, enabled: open && !contract });
  const tenantsQuery = useQuery({
    queryKey: ['tenants'],
    queryFn: () => tenantsApi.list(),
    enabled: open,
  });

  const tenants = tenantsQuery.data ?? [];
  const selectedRoom = contract
    ? {
        id: contract.roomId,
        buildingId: contract.room.buildingId,
        maxOccupants: contract.room.maxOccupants,
        name: contract.room.name,
      }
    : pickedRoom && pickedRoom.id === roomId && buildingId !== undefined ? { ...pickedRoom, buildingId } : undefined;
  const servicesQuery = useQuery({
    queryKey: ['services', selectedRoom?.buildingId],
    queryFn: () => servicesApi.list(selectedRoom!.buildingId),
    enabled: open && selectedRoom !== undefined,
  });

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    setBuildingId(undefined);
    setFloor(undefined);
    setPickedRoom(undefined);
    if (!contract) {
      form.setFieldsValue({ deposit: 0 });
      return;
    }

    form.setFieldsValue({
      roomId: contract.roomId,
      startDate: dayjs(contract.startDate),
      endDate: contract.endDate ? dayjs(contract.endDate) : null,
      rentPrice: contract.rentPrice,
      deposit: contract.deposit,
      moveInElectric: contract.moveInElectric ?? null,
      moveInWater: contract.moveInWater ?? null,
      reason: '',
      tenantIds: (contract.tenants ?? []).map(({ tenantId }) => tenantId),
      primaryTenantId: contract.tenants?.find(({ isPrimary }) => isPrimary)?.tenantId,
      selectedServiceIds: (contract.services ?? []).map(({ serviceId }) => serviceId),
      serviceQuantities: Object.fromEntries(
        (contract.services ?? []).map(({ serviceId, quantity }) => [serviceId, quantity]),
      ),
    });
  }, [open, contract, form]);

  useEffect(() => {
    if (!selectedRoom || !servicesQuery.isSuccess) return;
    if (contract) {
      form.setFieldsValue({
        selectedServiceIds: (contract.services ?? []).map(({ serviceId }) => serviceId),
        serviceQuantities: Object.fromEntries(
          (contract.services ?? []).map(({ serviceId, quantity }) => [serviceId, quantity]),
        ),
      });
      return;
    }

    const activeServices = (servicesQuery.data ?? []).filter((service) => service.isActive);
    form.setFieldsValue({
      selectedServiceIds: activeServices.map((service) => service.id),
      serviceQuantities: Object.fromEntries(
        activeServices.filter((service) => service.unit === 'PER_QUANTITY').map((service) => [service.id, 1]),
      ),
    });
  }, [roomId, selectedRoom?.buildingId, servicesQuery.data, servicesQuery.isSuccess, contract, form]);

  useEffect(() => {
    const primaryTenantId = form.getFieldValue('primaryTenantId');
    if (tenantIds.length === 0) {
      form.setFieldValue('primaryTenantId', undefined);
    } else if (!tenantIds.includes(primaryTenantId)) {
      form.setFieldValue('primaryTenantId', tenantIds[0]);
    }
  }, [tenantIds, form]);

  function clearRoom() {
    setPickedRoom(undefined);
    form.setFieldsValue({ roomId: undefined, selectedServiceIds: [], serviceQuantities: {} });
  }

  const handleFinish = (values: ContractFormValues) => {
    const {
      startDate, endDate, selectedServiceIds: serviceIds = [], serviceQuantities = {}, moveInElectric, moveInWater, reason, ...contractValues
    } = values;
    const services = (servicesQuery.data ?? [])
      .filter((service) => serviceIds.includes(service.id))
      .map((service) => ({
        serviceId: service.id,
        quantity: service.unit === 'PER_QUANTITY' ? (serviceQuantities[service.id] ?? 1) : 1,
      }));

    onSubmit({
      ...contractValues,
      startDate: startDate.format('YYYY-MM-DD'),
      ...(contract ? { endDate: endDate ? endDate.format('YYYY-MM-DD') : null } : endDate && { endDate: endDate.format('YYYY-MM-DD') }),
      moveInElectric: moveInElectric ?? null,
      moveInWater: moveInWater ?? null,
      ...(contract && { reason: reason?.trim() ?? '' }),
      services,
    });
  };

  const selectedTenants = tenants.filter((tenant) => tenantIds.includes(tenant.id));
  const contractServiceIds = new Set((contract?.services ?? []).map(({ serviceId }) => serviceId));
  const services = (servicesQuery.data ?? []).filter((service) => service.isActive || contractServiceIds.has(service.id));
  const optionError = (!contract && buildingsQuery.isError)
    ? buildingsQuery.error
    : tenantsQuery.isError
      ? tenantsQuery.error
      : servicesQuery.isError
        ? servicesQuery.error
        : null;
  const hasOptionLoadError = optionError !== null;

  return (
    <Modal
      open={open}
      title={contract ? 'Chỉnh sửa hợp đồng' : 'Thêm hợp đồng'}
      okText="Lưu"
      cancelText="Hủy"
      confirmLoading={submitting}
      okButtonProps={{
        disabled: hasOptionLoadError || tenantsQuery.isLoading || Boolean(selectedRoom && !servicesQuery.isSuccess),
      }}
      onCancel={onCancel}
      onOk={() => form.submit()}
      forceRender
      destroyOnHidden
    >
      {hasOptionLoadError && (
        <Alert
          type="error"
          showIcon
          message={getErrorMessage(optionError)}
          style={{ marginBottom: 16 }}
        />
      )}
      <Form
        form={form}
        layout="vertical"
        onFinish={handleFinish}
        initialValues={{ deposit: 0 }}
      >
        {contract && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 16 }}
            title="Mọi thay đổi đều được ghi vào lịch sử hợp đồng"
            description="Khách thuê xem được giá trị cũ, giá trị mới và lý do sửa. Khi hợp đồng đã có hóa đơn: không đổi được ngày bắt đầu và chỉ số lúc nhận phòng, ngày kết thúc không được lùi vào tháng đã lập hóa đơn. Giá thuê, dịch vụ mới chỉ áp dụng cho hóa đơn tạo sau khi sửa."
          />
        )}
        {contract ? (
          <>
            <Form.Item name="roomId" hidden><InputNumber /></Form.Item>
            <Form.Item label="Phòng">{contract.room.building?.name} — {contract.room.name}</Form.Item>
          </>
        ) : (
          <>
            <Form.Item label="Tòa nhà" htmlFor="contract-form-building" required>
              <Select id="contract-form-building" placeholder="Chọn tòa nhà" showSearch={{ optionFilterProp: 'label' }}
                loading={buildingsQuery.isLoading} value={buildingId}
                options={buildingsQuery.data?.map(({ id, name }) => ({ value: id, label: name }))}
                onChange={(value: number) => { setBuildingId(value); setFloor(undefined); clearRoom(); }} />
            </Form.Item>
            <Form.Item label="Tầng" htmlFor="contract-form-floor">
              <FloorSelect id="contract-form-floor" buildingId={buildingId} value={floor}
                onChange={(value) => { setFloor(value); clearRoom(); }} />
            </Form.Item>
            <Form.Item name="roomId" label="Phòng trống" htmlFor="contract-form-room"
              rules={[{ required: true, message: 'Vui lòng chọn phòng trống' }]}>
              <RoomSelect id="contract-form-room" buildingId={buildingId} floor={floor} status="VACANT" placeholder="Tìm phòng trống"
                onChange={(_, room) => {
                  setPickedRoom(room);
                  form.setFieldsValue({ rentPrice: room?.baseRent, selectedServiceIds: [], serviceQuantities: {} });
                }} />
            </Form.Item>
          </>
        )}

        <Form.Item
          name="tenantIds"
          label="Khách thuê"
          rules={[
            { required: true, type: 'array', min: 1, message: 'Chọn ít nhất một khách thuê' },
            {
              validator: (_, value: number[] | undefined) =>
                value && selectedRoom && value.length > selectedRoom.maxOccupants
                  ? Promise.reject(new Error(`Phòng này chỉ cho phép tối đa ${selectedRoom.maxOccupants} người`))
                  : Promise.resolve(),
            },
          ]}
        >
          <Select
            mode="multiple"
            showSearch
            loading={tenantsQuery.isLoading}
            placeholder="Tìm và chọn khách thuê"
            optionFilterProp="label"
            options={tenants.map((tenant: Tenant) => ({
              value: tenant.id,
              label: `${tenant.fullName} (${tenant.phone})`,
            }))}
          />
        </Form.Item>

        {selectedTenants.length > 0 && (
          <Form.Item
            name="primaryTenantId"
            label="Người đại diện"
            rules={[{ required: true, message: 'Vui lòng chọn người đại diện' }]}
          >
            <Radio.Group>
              <Space direction="vertical">
                {selectedTenants.map((tenant) => (
                  <Radio key={tenant.id} value={tenant.id}>
                    {tenant.fullName} ({tenant.phone})
                  </Radio>
                ))}
              </Space>
            </Radio.Group>
          </Form.Item>
        )}

        <Form.Item name="startDate" label="Ngày bắt đầu" rules={[{ required: true, message: 'Vui lòng chọn ngày bắt đầu' }]}>
          <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} placeholder="Chọn ngày bắt đầu" />
        </Form.Item>

        <Form.Item
          name="endDate"
          label="Ngày kết thúc"
          rules={[
            ({ getFieldValue }) => ({
              validator(_, value: Dayjs | null | undefined) {
                const startDate = getFieldValue('startDate') as Dayjs | undefined;
                if (!value || !startDate || !value.isBefore(startDate, 'day')) return Promise.resolve();
                return Promise.reject(new Error('Ngày kết thúc phải từ ngày bắt đầu trở đi'));
              },
            }),
          ]}
        >
          <DatePicker
            format="DD/MM/YYYY"
            style={{ width: '100%' }}
            placeholder="Không bắt buộc"
            disabledDate={(date) => {
              const startDate = form.getFieldValue('startDate');
              return startDate ? date.isBefore(startDate, 'day') : false;
            }}
          />
        </Form.Item>

        <Form.Item
          name="rentPrice"
          label="Giá thuê (đ/tháng)"
          rules={[
            { required: true, message: 'Vui lòng nhập giá thuê' },
            { type: 'number', max: MAX_DB_INT, message: `Giá thuê không được vượt ${formatVND(MAX_DB_INT)}` },
          ]}
        >
          <InputNumber min={0} max={MAX_DB_INT} step={100000} style={{ width: '100%' }} />
        </Form.Item>

        <Form.Item
          name="deposit"
          label="Tiền cọc (đ)"
          rules={[
            { required: true, message: 'Vui lòng nhập tiền cọc' },
            { type: 'number', max: MAX_DB_INT, message: `Tiền cọc không được vượt ${formatVND(MAX_DB_INT)}` },
          ]}
        >
          <InputNumber min={0} max={MAX_DB_INT} step={100000} style={{ width: '100%' }} />
        </Form.Item>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Form.Item name="moveInElectric" label="Chỉ số điện lúc nhận phòng" style={{ flex: '1 1 180px' }}
            tooltip="Ghi khi khách vào ở giữa tháng: hóa đơn tháng đầu tính điện từ số này thay vì chỉ số đầu tháng.">
            <InputNumber min={0} max={MAX_DB_INT} precision={0} style={{ width: '100%' }} placeholder="Không bắt buộc (kWh)" />
          </Form.Item>
          <Form.Item name="moveInWater" label="Chỉ số nước lúc nhận phòng" style={{ flex: '1 1 180px' }}
            tooltip="Ghi khi khách vào ở giữa tháng: hóa đơn tháng đầu tính nước từ số này thay vì chỉ số đầu tháng.">
            <InputNumber min={0} max={MAX_DB_INT} precision={0} style={{ width: '100%' }} placeholder="Không bắt buộc (m³)" />
          </Form.Item>
        </div>

        <Form.Item label="Dịch vụ">
          {!selectedRoom && <Typography.Text type="secondary">Chọn phòng để xem dịch vụ của tòa nhà.</Typography.Text>}
          {selectedRoom && servicesQuery.isLoading && <Typography.Text type="secondary">Đang tải dịch vụ...</Typography.Text>}
          {selectedRoom && !servicesQuery.isLoading && services.length === 0 && (
            <Typography.Text type="secondary">Tòa nhà chưa có dịch vụ đang hoạt động.</Typography.Text>
          )}
          {services.length > 0 && (
            <Form.Item name="selectedServiceIds" noStyle>
              <Checkbox.Group style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {services.map((service) => (
                  <Checkbox key={service.id} value={service.id}>
                    {service.name} — {formatVND(service.price)}/{SERVICE_UNIT_LABEL[service.unit]}
                    {!service.isActive && ' (đã ngừng áp dụng)'}
                  </Checkbox>
                ))}
              </Checkbox.Group>
            </Form.Item>
          )}
        </Form.Item>

        {services
          .filter((service) => service.unit === 'PER_QUANTITY' && selectedServiceIds.includes(service.id))
          .map((service) => (
            <Form.Item
              key={service.id}
              name={['serviceQuantities', service.id]}
              label={`Số lượng — ${service.name}`}
              rules={[{ required: true, message: 'Vui lòng nhập số lượng' }]}
              initialValue={1}
            >
              <InputNumber min={1} precision={0} style={{ width: '100%' }} />
            </Form.Item>
          ))}

        {contract && (
          <Form.Item
            name="reason"
            label="Lý do sửa hợp đồng"
            rules={[
              { required: true, whitespace: true, message: 'Vui lòng nhập lý do sửa hợp đồng' },
              { min: 5, message: 'Lý do cần ít nhất 5 ký tự' },
              { max: 500, message: 'Lý do tối đa 500 ký tự' },
            ]}
          >
            <Input.TextArea rows={2} maxLength={500} showCount placeholder="VD: Gia hạn thêm 6 tháng theo thỏa thuận ngày 20/12" />
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}
