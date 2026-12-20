import { FileDoneOutlined, HomeOutlined, TeamOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Card, Descriptions, Empty, Flex, List, Skeleton, Space, Tag, Typography } from 'antd';
import { getErrorMessage } from '../../api/client';
import { portalApi } from '../../api/portal';
import { ContractHistory } from '../../components/ContractHistory';
import { formatDate, formatVND } from '../../utils/format';
import { CONTRACT_STATUS, SERVICE_UNIT } from '../../utils/status';

export default function PortalContractPage() {
  const { data, isPending, isError, error } = useQuery({
    queryKey: ['portal', 'me'],
    queryFn: portalApi.getMe,
  });

  const contract = data?.contract ?? null;
  const history = useQuery({
    queryKey: ['portal', 'contract-history'],
    queryFn: portalApi.getContractHistory,
    enabled: contract !== null,
  });

  return (
    <Flex vertical gap="middle" style={{ maxWidth: 800, margin: '0 auto', paddingBottom: 24, minWidth: 0 }}>
      <Card styles={{ body: { padding: 16 } }}>
        <Space>
          <FileDoneOutlined style={{ fontSize: 18, color: '#1677ff' }} />
          <Typography.Title level={4} style={{ margin: 0 }}>
            Thông tin hợp đồng thuê
          </Typography.Title>
        </Space>
      </Card>

      {isPending && (
        <Card>
          <Skeleton active paragraph={{ rows: 5 }} />
        </Card>
      )}

      {isError && <Alert type="error" showIcon message={getErrorMessage(error)} />}

      {!isPending && !isError && !contract && (
        <Card>
          <Empty description="Bạn chưa có hợp đồng thuê đang hiệu lực. Vui lòng liên hệ chủ nhà để được xếp phòng." />
        </Card>
      )}

      {contract && (
        <>
          <Card
            title={
              <Space>
                <HomeOutlined />
                <span>Phòng {contract.room.name}</span>
              </Space>
            }
            extra={<Tag color={CONTRACT_STATUS[contract.status].color}>{CONTRACT_STATUS[contract.status].label}</Tag>}
            styles={{ body: { padding: 16 } }}
          >
            <Descriptions size="small" column={{ xs: 1, sm: 2 }}>
              <Descriptions.Item label="Tòa nhà">{contract.room.building.name}</Descriptions.Item>
              <Descriptions.Item label="Địa chỉ">{contract.room.building.address}</Descriptions.Item>
              {contract.room.floor !== null && (
                <Descriptions.Item label="Tầng">Tầng {contract.room.floor}</Descriptions.Item>
              )}
              {contract.room.area !== null && (
                <Descriptions.Item label="Diện tích">{contract.room.area} m²</Descriptions.Item>
              )}
              <Descriptions.Item label="Giá thuê hàng tháng">
                <Typography.Text strong>{formatVND(contract.rentPrice)}</Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="Tiền cọc">
                <Typography.Text strong>{formatVND(contract.deposit)}</Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="Ngày bắt đầu">{formatDate(contract.startDate)}</Descriptions.Item>
              <Descriptions.Item label="Ngày kết thúc">
                {contract.endDate ? formatDate(contract.endDate) : 'Không thời hạn'}
              </Descriptions.Item>
            </Descriptions>
          </Card>

          <Card
            title={
              <Space>
                <TeamOutlined />
                <span>Người ở trong phòng ({contract.tenants.length}/{contract.room.maxOccupants})</span>
              </Space>
            }
            styles={{ body: { padding: 16 } }}
          >
            <List
              size="small"
              dataSource={contract.tenants}
              locale={{ emptyText: 'Chưa có thông tin người ở' }}
              renderItem={(item) => (
                <List.Item>
                  <Flex justify="space-between" align="center" style={{ width: '100%' }} wrap="wrap" gap={8}>
                    <div>
                      <Typography.Text strong>{item.tenant.fullName}</Typography.Text>
                      <div>
                        <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                          SĐT: {item.tenant.phone}
                        </Typography.Text>
                      </div>
                    </div>
                    {item.isPrimary && <Tag color="blue">Người đại diện</Tag>}
                  </Flex>
                </List.Item>
              )}
            />
          </Card>

          <Card title="Dịch vụ đăng ký" styles={{ body: { padding: 16 } }}>
            <List
              size="small"
              dataSource={contract.services}
              locale={{ emptyText: 'Phòng không đăng ký dịch vụ bổ sung nào' }}
              renderItem={(item) => (
                <List.Item>
                  <Flex justify="space-between" align="center" style={{ width: '100%' }} gap={8}>
                    <div>
                      <Typography.Text strong>{item.service.name}</Typography.Text>
                      {item.service.unit === 'PER_QUANTITY' && (
                        <div>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            Số lượng: {item.quantity}
                          </Typography.Text>
                        </div>
                      )}
                    </div>
                    <Typography.Text>
                      {formatVND(item.service.price)}
                      {SERVICE_UNIT[item.service.unit].suffix}
                    </Typography.Text>
                  </Flex>
                </List.Item>
              )}
            />
          </Card>

          <ContractHistory
            entries={history.data}
            loading={history.isPending}
            error={history.isError ? history.error : undefined}
            description="Mọi lần chủ nhà tạo, sửa hoặc kết thúc hợp đồng đều được ghi lại kèm lý do và không thể xóa."
          />
        </>
      )}
    </Flex>
  );
}
