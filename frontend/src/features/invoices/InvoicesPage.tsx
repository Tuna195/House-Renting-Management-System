import { ThunderboltOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, DatePicker, Grid, Modal, Select, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { buildingsApi } from '../../api/buildings';
import { getErrorMessage } from '../../api/client';
import { invoicesApi } from '../../api/invoices';
import { InvoiceStatusTag } from '../../components/InvoiceStatusTag';
import { PageHeading } from '../../components/PageHeading';
import type { InvoiceGenerationResult, InvoiceSkipReason, InvoiceStatus, InvoiceSummary } from '../../types';
import { formatPeriod, formatVND } from '../../utils/format';
import { billingSearch, readBillingSearch } from '../../utils/billingSearch';
import { INVOICE_STATUS } from '../../utils/status';
import { formatInvoiceDueDate, isInvoiceOverdue } from './invoiceDates';

const statusOptions = (Object.keys(INVOICE_STATUS) as InvoiceStatus[]).map((value) => ({
  value, label: INVOICE_STATUS[value].label,
}));

const skipLabels: Record<InvoiceSkipReason, string> = {
  ALREADY_EXISTS: 'Đã có hóa đơn',
  MULTIPLE_CONTRACTS: 'Có nhiều hợp đồng trong kỳ, cần đối chiếu chỉ số',
  PARTIAL_PERIOD: 'Hợp đồng chưa đủ tháng, cần xác nhận số ngày thuê',
};

function GenerationSummary({ result }: { result: InvoiceGenerationResult }) {
  return (
    <>
      <p>Đã tạo: <strong>{result.created}</strong> · Bỏ qua: <strong>{result.skipped.length}</strong> · Thiếu chỉ số: <strong>{result.missingReadings.length}</strong></p>
      {result.skipped.length > 0 && (
        <>
          <Typography.Text strong>Hợp đồng bỏ qua</Typography.Text>
          <ul>
            {result.skipped.map(({ contractId, roomName, reason }) => (
              <li key={contractId}>{roomName} (hợp đồng #{contractId}): {skipLabels[reason]}</li>
            ))}
          </ul>
        </>
      )}
      {result.missingReadings.length > 0 && (
        <>
          <Typography.Text strong>Phòng thiếu chỉ số</Typography.Text>
          <ul>
            {result.missingReadings.map(({ contractId, roomName }) => (
              <li key={contractId}>{roomName} (hợp đồng #{contractId})</li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export default function InvoicesPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const screens = Grid.useBreakpoint();
  const [search, setSearch] = useSearchParams();
  const { buildingId, period } = readBillingSearch(search);
  const month = period ? dayjs(`${period}-01`) : null;
  const [status, setStatus] = useState<InvoiceStatus>();
  const [report, setReport] = useState<{ buildingId: number; period: string; building: string; result: InvoiceGenerationResult } | null>(null);
  const canGenerate = buildingId !== undefined && Boolean(period);
  const generateHint = 'Chọn tòa nhà và kỳ hóa đơn để tạo';
  const filters = { buildingId, period, status };

  const buildings = useQuery({ queryKey: ['buildings'], queryFn: buildingsApi.list });
  const selectedBuilding = buildings.data?.find(({ id }) => id === buildingId);
  const invoices = useQuery({ queryKey: ['invoices', 'list', filters], queryFn: () => invoicesApi.list(filters) });
  const generate = useMutation({
    mutationFn: invoicesApi.generate,
    onSuccess: (result, input) => {
      const building = buildings.data?.find(({ id }) => id === input.buildingId)?.name ?? `Tòa nhà #${input.buildingId}`;
      setReport({ buildingId: input.buildingId, period: input.period, building, result });
      return queryClient.invalidateQueries({ queryKey: ['invoices', 'list'] });
    },
    onError: (error) => {
      message.error(getErrorMessage(error));
      void queryClient.invalidateQueries({ queryKey: ['invoices', 'list'] });
    },
  });

  const columns: ColumnsType<InvoiceSummary> = [
    {
      title: 'Hóa đơn',
      render: (_, invoice) => (
        <div style={{ overflowWrap: 'anywhere' }}>
          <Link to={`/invoices/${invoice.id}`} aria-label={`Hóa đơn phòng ${invoice.room.name}, ${formatPeriod(invoice.period)}`}>
            {invoice.room.name} · {formatPeriod(invoice.period)}
          </Link>
          <div>{invoice.building.name}</div>
          {!screens.md && <small>{invoice.primaryTenant?.fullName ?? 'Chưa có người đại diện'}</small>}
        </div>
      ),
    },
    { title: 'Người đại diện', responsive: ['md'], render: (_, invoice) => invoice.primaryTenant?.fullName ?? '—' },
    {
      title: 'Tổng tiền',
      dataIndex: 'totalAmount',
      align: 'right',
      width: screens.md ? 150 : '52%',
      render: (amount: number, invoice) => (
        <>
          <Typography.Text strong>{formatVND(amount)}</Typography.Text>
          {!screens.md && <div><small>Hạn {formatInvoiceDueDate(invoice.dueDate)}</small></div>}
          {!screens.md && <InvoiceStatusTag status={invoice.status} overdue={isInvoiceOverdue(invoice.dueDate)} />}
        </>
      ),
    },
    { title: 'Hạn đóng', dataIndex: 'dueDate', responsive: ['md'], render: formatInvoiceDueDate },
    {
      title: 'Trạng thái',
      responsive: ['md'],
      render: (_, invoice) => <InvoiceStatusTag status={invoice.status} overdue={isInvoiceOverdue(invoice.dueDate)} />,
    },
  ];

  return (
    <div className="page-stack">
      <PageHeading title="Hóa đơn" description="Tạo hóa đơn nháp từ tiền thuê, phí dịch vụ và chỉ số điện nước đã lưu. Mở từng hóa đơn để kiểm tra rồi phát hành.">
        <Link className="page-action-link" to={{ pathname: '/meter-readings', search: billingSearch({ buildingId, period }).toString() }}>
          <ThunderboltOutlined aria-hidden /> Ghi chỉ số điện nước
        </Link>
      </PageHeading>
      <Card>
        <div className="page-stack">
          <div className="field-row">
            <div>
              <label htmlFor="invoice-building">Tòa nhà</label>
              <Select id="invoice-building" aria-label="Tòa nhà" placeholder="Tất cả tòa nhà" allowClear value={buildingId}
                onChange={(value) => setSearch(billingSearch({ buildingId: value, period }), { replace: true })}
                loading={buildings.isLoading} options={buildings.data?.map(({ id, name }) => ({ value: id, label: name }))} />
            </div>
            <div>
              <label htmlFor="invoice-period">Kỳ hóa đơn</label>
              <DatePicker id="invoice-period" aria-label="Kỳ hóa đơn" placeholder="Chọn kỳ hóa đơn" picker="month" format="MM/YYYY" value={month}
                onChange={(value) => setSearch(billingSearch({ buildingId, period: value?.format('YYYY-MM') }), { replace: true })} />
            </div>
            <div>
              <label htmlFor="invoice-status">Trạng thái</label>
              <Select id="invoice-status" aria-label="Trạng thái" placeholder="Mọi trạng thái" allowClear value={status}
                onChange={setStatus} options={statusOptions} />
            </div>
          </div>
          <div className="reading-actions">
            <Button type="primary" disabled={!canGenerate} loading={generate.isPending} aria-describedby="generate-invoice-hint"
              onClick={() => {
                if (buildingId !== undefined && period) generate.mutate({ buildingId, period });
              }}>Tạo hóa đơn kỳ này</Button>
            <Typography.Text id="generate-invoice-hint" type="secondary">
              {canGenerate ? 'Hóa đơn mới sẽ ở trạng thái Nháp.' : generateHint}
            </Typography.Text>
          </div>
          {selectedBuilding?.waterBillingType === 'PER_PERSON' && (
            <Alert type="warning" showIcon title="Tạo hóa đơn tự động hiện yêu cầu tính tiền nước theo m³."
              description={<Link to={{ pathname: '/buildings', search: billingSearch({ buildingId }).toString() }}>Mở bảng giá của tòa nhà</Link>} />
          )}
          {buildings.isError && <Alert type="error" title={getErrorMessage(buildings.error)} />}
        </div>
      </Card>
      <Card title={<h2>Danh sách hóa đơn</h2>}>
        {invoices.isError ? (
          <Alert type="error" title={getErrorMessage(invoices.error)} />
        ) : (
          <Table rowKey="id" size="small" tableLayout="fixed" loading={invoices.isLoading} columns={columns} dataSource={invoices.data}
            locale={{ emptyText: 'Chưa có hóa đơn khớp với bộ lọc này.' }} />
        )}
      </Card>
      <Modal
        title={report ? `Kết quả tạo hóa đơn · ${report.building} · ${formatPeriod(report.period)}` : 'Kết quả tạo hóa đơn'}
        open={report !== null}
        onCancel={() => setReport(null)}
        footer={<Button onClick={() => setReport(null)}>Đóng</Button>}
      >
        {report && <GenerationSummary result={report.result} />}
        {!!report?.result.missingReadings.length && (
          <Link to={{ pathname: '/meter-readings', search: billingSearch(report).toString() }}>Ghi chỉ số còn thiếu</Link>
        )}
      </Modal>
    </div>
  );
}
