import { FileTextOutlined, RightOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Empty, Flex, Segmented, Skeleton, Space, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { getErrorMessage } from '../../api/client';
import { InvoiceStatusTag } from '../../components/InvoiceStatusTag';
import type { PortalInvoiceSummary } from '../../types';
import { formatPeriod, formatVND } from '../../utils/format';
import { formatInvoiceDate, isInvoiceOverdue } from '../invoices/invoiceDates';
import { CachedInvoiceAlert, usePortalInvoiceList } from './offlineInvoices';

type InvoiceFilter = 'ALL' | 'UNPAID' | 'PAID';

function needsPayment(invoice: PortalInvoiceSummary) {
  return invoice.status === 'UNPAID' || invoice.status === 'PARTIAL';
}

export default function PortalInvoicesPage() {
  const [filter, setFilter] = useState<InvoiceFilter>('ALL');

  const { data: result, isPending, isError, error } = usePortalInvoiceList();
  const data = result?.value ?? [];

  const filteredInvoices = useMemo(() => {
    if (filter === 'UNPAID') return data.filter(needsPayment);
    if (filter === 'PAID') return data.filter((item) => item.status === 'PAID');
    return data;
  }, [data, filter]);

  const unpaidCount = useMemo(() => data.filter(needsPayment).length, [data]);

  return (
    <Flex vertical gap="middle" style={{ maxWidth: 800, margin: '0 auto', paddingBottom: 24, minWidth: 0 }}>
      <CachedInvoiceAlert savedAt={result?.savedAt} />
      <Card styles={{ body: { padding: 16 } }}>
        <Flex vertical gap={12}>
          <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
            <Space>
              <FileTextOutlined style={{ fontSize: 18, color: '#1677ff' }} />
              <Typography.Title level={4} style={{ margin: 0 }}>
                Hóa đơn tiền phòng
              </Typography.Title>
            </Space>
            {unpaidCount > 0 && (
              <Typography.Text type="danger" strong>
                {unpaidCount} hóa đơn chưa hoàn tất
              </Typography.Text>
            )}
          </Flex>

          <Segmented<InvoiceFilter>
            block
            value={filter}
            onChange={setFilter}
            options={[
              { label: `Tất cả (${data.length})`, value: 'ALL' },
              { label: `Cần đóng (${unpaidCount})`, value: 'UNPAID' },
              { label: 'Đã đóng', value: 'PAID' },
            ]}
          />
        </Flex>
      </Card>

      {isPending && (
        <Card>
          <Skeleton active paragraph={{ rows: 4 }} />
        </Card>
      )}

      {isError && <Alert type="error" showIcon message={getErrorMessage(error)} />}

      {!isPending && !isError && filteredInvoices.length === 0 && (
        <Card>
          <Empty
            description={
              filter === 'ALL'
                ? 'Chưa có hóa đơn nào được phát hành'
                : 'Không có hóa đơn phù hợp với bộ lọc'
            }
          />
        </Card>
      )}

      {!isPending &&
        !isError &&
        filteredInvoices.map((invoice) => {
          const overdue = isInvoiceOverdue(invoice.dueDate);
          const outstanding = Math.max(0, invoice.totalAmount - invoice.paidAmount);
          const highlight = needsPayment(invoice);

          return (
            <Card
              key={invoice.id}
              styles={{ body: { padding: 16 } }}
              style={
                highlight
                  ? {
                      borderColor: overdue ? '#ff4d4f' : '#fa8c16',
                      backgroundColor: overdue ? '#fff2f0' : '#fffbe6',
                    }
                  : undefined
              }
            >
              <Flex vertical gap={10} style={{ minWidth: 0 }}>
                <Flex justify="space-between" align="flex-start" gap={8} wrap="wrap">
                  <div style={{ minWidth: 0 }}>
                    <Typography.Title level={5} style={{ margin: 0 }}>
                      {formatPeriod(invoice.period)}{invoice.revision > 1 && ` · Lần ${invoice.revision}`}
                    </Typography.Title>
                    <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                      Phòng {invoice.room.name} · {invoice.building.name}
                    </Typography.Text>
                  </div>
                  <InvoiceStatusTag status={invoice.status} overdue={overdue} />
                </Flex>

                <Flex justify="space-between" align="flex-end" wrap="wrap" gap={8}>
                  <div>
                    <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
                      {invoice.status === 'PARTIAL' ? 'Còn phải đóng' : 'Tổng tiền'}
                    </Typography.Text>
                    <Typography.Title
                      level={4}
                      style={{ margin: 0, color: highlight ? '#cf1322' : '#1f2937' }}
                    >
                      {formatVND(invoice.status === 'PARTIAL' ? outstanding : invoice.totalAmount)}
                    </Typography.Title>
                    {invoice.status === 'PARTIAL' && (
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        Tổng kỳ: {formatVND(invoice.totalAmount)} · Đã trả: {formatVND(invoice.paidAmount)}
                      </Typography.Text>
                    )}
                  </div>

                  <Flex vertical align="flex-end" gap={6}>
                    <Typography.Text type={overdue && highlight ? 'danger' : 'secondary'} style={{ fontSize: 13 }}>
                      Hạn đóng: {formatInvoiceDate(invoice.dueDate)}
                    </Typography.Text>
                    <Link to={`/portal/invoices/${invoice.id}`}>
                      <Button type={highlight ? 'primary' : 'default'} size="small" icon={<RightOutlined />} iconPlacement="end">
                        Xem chi tiết
                      </Button>
                    </Link>
                  </Flex>
                </Flex>
              </Flex>
            </Card>
          );
        })}
    </Flex>
  );
}
