// Nhật ký thay đổi hợp đồng: dùng chung cho trang chi tiết hợp đồng (chủ nhà) và cổng khách thuê,
// để hai bên cùng thấy ai đã sửa gì, khi nào và lý do gì.
import { HistoryOutlined } from '@ant-design/icons';
import { Alert, Card, Empty, List, Space, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { getErrorMessage } from '../api/client';
import type { ContractAuditAction, ContractChange, ContractHistoryEntry, ContractStatus } from '../types';
import { formatVND } from '../utils/format';
import { CONTRACT_STATUS } from '../utils/status';

const ACTIONS: Record<ContractAuditAction, { label: string; color: string }> = {
  CREATED: { label: 'Tạo hợp đồng', color: 'green' },
  UPDATED: { label: 'Sửa hợp đồng', color: 'orange' },
  ENDED: { label: 'Kết thúc hợp đồng', color: 'default' },
  DELETED: { label: 'Xóa hợp đồng', color: 'red' },
};

const MONEY_FIELDS = new Set(['rentPrice', 'deposit']);
const DATE_FIELDS = new Set(['startDate', 'endDate']);

/** Giá trị trong log lưu dạng thô (ngày YYYY-MM-DD, tiền là số): đổi sang dạng dễ đọc. */
export function formatChangeValue(field: string, value: ContractChange['from']): string {
  if (value === null || value === '') return field === 'endDate' ? 'Không thời hạn' : '—';
  if (MONEY_FIELDS.has(field) && typeof value === 'number') return formatVND(value);
  if (DATE_FIELDS.has(field) && typeof value === 'string') return value.split('-').reverse().join('/');
  if (field === 'status' && typeof value === 'string') return CONTRACT_STATUS[value as ContractStatus]?.label ?? value;
  return String(value);
}

function ChangeLine({ change, action }: { change: ContractChange; action: ContractAuditAction }) {
  // Lúc tạo hợp đồng chỉ có giá trị mới; lúc xóa chỉ còn giá trị cũ.
  if (action === 'CREATED') {
    return <li>{change.label}: <b>{formatChangeValue(change.field, change.to)}</b></li>;
  }
  if (action === 'DELETED') {
    return <li>{change.label}: {formatChangeValue(change.field, change.from)}</li>;
  }
  return (
    <li>
      {change.label}: <Typography.Text delete type="secondary">{formatChangeValue(change.field, change.from)}</Typography.Text>
      {' → '}<b>{formatChangeValue(change.field, change.to)}</b>
    </li>
  );
}

interface Props {
  entries?: ContractHistoryEntry[];
  loading?: boolean;
  error?: unknown;
  /** Mô tả ngắn dưới tiêu đề (khác nhau giữa chủ nhà và khách). */
  description?: string;
}

export function ContractHistory({ entries, loading, error, description }: Props) {
  return (
    <Card
      title={<Space><HistoryOutlined /><span>Lịch sử thay đổi hợp đồng</span></Space>}
      styles={{ body: { paddingTop: 8 } }}
    >
      {description && <Typography.Paragraph type="secondary">{description}</Typography.Paragraph>}
      {error ? <Alert type="error" showIcon title={getErrorMessage(error)} /> : (
        <List
          loading={loading}
          dataSource={entries ?? []}
          locale={{ emptyText: <Empty description="Chưa có thay đổi nào được ghi nhận" /> }}
          renderItem={(entry) => {
            const action = ACTIONS[entry.action];
            // Lúc tạo, bỏ các trường trống cho gọn.
            const changes = entry.action === 'CREATED' ? entry.changes.filter(({ to }) => to !== null && to !== '') : entry.changes;
            return (
              <List.Item>
                <div style={{ width: '100%' }}>
                  <Space wrap size={[8, 4]}>
                    <Tag color={action.color}>{action.label}</Tag>
                    <Typography.Text type="secondary">
                      {dayjs(entry.createdAt).format('HH:mm DD/MM/YYYY')} · {entry.actorName}
                    </Typography.Text>
                  </Space>
                  {entry.reason && (
                    <div style={{ marginTop: 4 }}>
                      <Typography.Text strong>{entry.action === 'UPDATED' ? 'Lý do: ' : 'Ghi chú: '}</Typography.Text>
                      {entry.reason}
                    </div>
                  )}
                  {changes.length > 0 && <ul style={{ margin: '4px 0 0', paddingInlineStart: 20 }}>
                    {changes.map((change) => <ChangeLine key={change.field} change={change} action={entry.action} />)}
                  </ul>}
                </div>
              </List.Item>
            );
          }}
        />
      )}
    </Card>
  );
}
