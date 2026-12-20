import { DownloadOutlined, LeftOutlined, PlusOutlined, RightOutlined, SearchOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Badge, Button, Card, DatePicker, Empty, Grid, Input, Progress, Select, Statistic, Table, Tabs, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { buildingsApi } from '../../api/buildings';
import { getErrorMessage } from '../../api/client';
import { invoicesApi, type InvoiceFilters } from '../../api/invoices';
import { InvoiceStatusTag } from '../../components/InvoiceStatusTag';
import { PageHeading } from '../../components/PageHeading';
import { FloorSelect, parseFloor, RoomSelect } from '../../components/RoomPickers';
import type { InvoiceIssueProgress, InvoiceListRow } from '../../types';
import { billingSearch, readBillingSearch } from '../../utils/billingSearch';
import { formatPeriod, formatVND } from '../../utils/format';
import { formatInvoiceDate, invoiceDaysOverdue, isInvoiceOverdue } from './invoiceDates';
import { InvoiceDetail } from './InvoiceDetailPage';
import { InvoiceGenerateModal } from './InvoiceGenerateModal';
import { CronRunsModal } from './CronRunsModal';
import { exportInvoices } from './exportInvoices';
import { PaymentReconciliation } from './PaymentReconciliation';

const tabs = [
  { key: 'ACTIVE', label: 'Tất cả' },
  { key: 'OVERDUE', label: 'Quá hạn' },
  { key: 'PARTIAL', label: 'Thu một phần' },
  { key: 'PAID', label: 'Đã thanh toán' },
  { key: 'DRAFT', label: 'Nháp' },
  { key: 'DUE', label: 'Cần thu' },
  { key: 'CANCELLED', label: 'Đã hủy' },
] as const;

type InvoiceTab = (typeof tabs)[number]['key'];
type IssueRun = Parameters<typeof invoicesApi.issueBulk>[0] & { buildingName: string };

function InvoiceSearch({ value, onSearch }: { value: string; onSearch: (query: string) => void }) {
  const [input, setInput] = useState(value);
  useEffect(() => setInput((previous) => previous.trim() === value ? previous : value), [value]);
  useEffect(() => {
    if (input.trim() === value) return;
    const timer = setTimeout(() => onSearch(input.trim()), 250);
    return () => clearTimeout(timer);
  }, [input, value, onSearch]);
  return <Input allowClear prefix={<SearchOutlined aria-hidden />} placeholder="Tìm khách thuê…"
    aria-label="Tìm khách thuê" maxLength={100} value={input}
    onChange={(event) => setInput(event.target.value)} className="invoice-search-input" />;
}

function Collected({ row }: { row: InvoiceListRow }) {
  if (row.status !== 'UNPAID' && row.status !== 'PARTIAL') return null;
  return <div className="invoice-cell-note">
    {row.paidAmount > 0 && <div>Đã thu {formatVND(row.paidAmount)}</div>}
    <div>Còn nợ {formatVND(Math.max(0, row.totalAmount - row.paidAmount))}</div>
  </div>;
}

function Status({ row }: { row: InvoiceListRow }) {
  if (row.status === 'PAID' && row.totalAmount === 0) return <Badge status="success" text="Miễn thu" />;
  return <InvoiceStatusTag status={row.status} overdue={isInvoiceOverdue(row.dueDate)} />;
}

function unsignedInt(value: string | null) {
  return value && /^(0|[1-9][0-9]{0,9})$/.test(value) && Number(value) <= 2_147_483_647 ? Number(value) : undefined;
}

export default function InvoicesPage() {
  const { message, modal } = App.useApp();
  const queryClient = useQueryClient();
  const screens = Grid.useBreakpoint();
  const [search, setSearch] = useSearchParams();
  const currentMonth = dayjs().format('YYYY-MM');
  // Mặc định tháng hiện tại và mọi tòa thuộc chủ nhà.
  const { buildingId, period = currentMonth } = readBillingSearch(search);
  const month = dayjs(`${period}-01`);
  const tab = tabs.find(({ key }) => key === search.get('status'))?.key ?? 'ACTIVE';
  const query = search.get('q')?.trim().slice(0, 100) ?? '';
  const floor = buildingId === undefined ? undefined : parseFloor(search.get('floor'));
  const roomId = buildingId === undefined ? undefined : unsignedInt(search.get('roomId')) || undefined;
  const page = unsignedInt(search.get('page')) || 1;
  // URL cũ dùng 25/50 được đưa về mặc định 10.
  const pageSize = search.get('pageSize') === '5' ? 5 : 10;
  const filters = { buildingId, period, status: tab, q: query || undefined, floor, roomId, page, pageSize } satisfies InvoiceFilters;
  const [reconciling, setReconciling] = useState(false);
  const exportSheet = useMutation({
    mutationFn: exportInvoices,
    onError: (error) => message.error(getErrorMessage(error)),
  });
  const [generating, setGenerating] = useState(false);
  const [cronOpen, setCronOpen] = useState(false);
  const [detail, setDetail] = useState<{ id: number; open: boolean }>();
  const [run, setRun] = useState<IssueRun>();
  const [progress, setProgress] = useState<InvoiceIssueProgress>();

  const changeFilters = useCallback((values: Record<string, string | undefined>) => {
    setSearch((previous) => {
      const next = new URLSearchParams(previous);
      next.delete('page');
      for (const [key, value] of Object.entries(values)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    }, { replace: true });
  }, [setSearch]);
  const changeQuery = useCallback((q: string) => changeFilters({ q }), [changeFilters]);

  const buildings = useQuery({ queryKey: ['buildings'], queryFn: buildingsApi.list });
  const selectedBuilding = buildings.data?.find(({ id }) => id === buildingId);
  const invoices = useQuery({
    queryKey: ['invoices', 'list', filters],
    queryFn: ({ signal }) => invoicesApi.list(filters, signal),
    staleTime: 10_000,
    gcTime: 60_000,
    placeholderData: (previous, previousQuery) => {
      const previousFilters = previousQuery?.queryKey[2] as InvoiceFilters | undefined;
      if (!previous || !previousFilters || previousFilters.buildingId !== filters.buildingId || previousFilters.period !== filters.period) return;
      const sameFilter = previousFilters.status === filters.status && previousFilters.floor === filters.floor
        && previousFilters.roomId === filters.roomId && previousFilters.q === filters.q;
      return { ...previous, rows: [], total: sameFilter ? previous.total : 0, filteredTotals: sameFilter ? previous.filteredTotals : undefined };
    },
  });
  const result = invoices.data;
  const stats = result?.summary;
  const totals = result?.filteredTotals ?? (!invoices.isPlaceholderData ? stats : undefined);
  const lastPage = Math.max(1, Math.ceil((result?.total ?? 0) / pageSize));
  useEffect(() => {
    if (!result || invoices.isPlaceholderData || page <= lastPage) return;
    setSearch((previous) => {
      const next = new URLSearchParams(previous);
      next.set('page', String(lastPage));
      return next;
    }, { replace: true });
  }, [result, invoices.isPlaceholderData, page, lastPage, setSearch]);

  const issueBulk = useMutation({
    mutationFn: async ({ buildingId: runBuilding, period: runPeriod, runId }: IssueRun) => {
      let step;
      do {
        step = await invoicesApi.issueBulk({ buildingId: runBuilding, period: runPeriod, runId });
        setProgress(step);
      } while (!step.done);
      return step;
    },
    onSuccess: ({ issued }) => { message.success(`Đã phát hành ${issued} hóa đơn`); },
    onSettled: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ['invoices', 'list'] }),
      queryClient.invalidateQueries({ queryKey: ['meter-readings'] }),
    ]),
  });

  function confirmIssue() {
    if (buildingId === undefined || !stats?.draft) return;
    const buildingName = selectedBuilding?.name ?? 'tòa nhà đã chọn';
    modal.confirm({
      title: 'Phát hành tất cả hóa đơn nháp?',
      content: `Phát hành ${stats.draft} hóa đơn nháp của ${buildingName}, ${formatPeriod(filters.period).toLowerCase()}.`,
      okText: 'Phát hành',
      cancelText: 'Để sau',
      onOk: () => {
        const nextRun = { buildingId, period, buildingName, runId: crypto.randomUUID() };
        setRun(nextRun);
        setProgress({ total: stats.draft, issued: 0, done: false });
        issueBulk.mutate(nextRun);
      },
    });
  }

  const wide = Boolean(screens.xl);
  const hasDebt = (row: InvoiceListRow) => row.status === 'UNPAID' || row.status === 'PARTIAL';
  const columns: ColumnsType<InvoiceListRow> = [
    {
      title: 'Phòng',
      render: (_, row) => (
        <div className="invoice-cell-identity">
          <Button type="link" size="small" className="invoice-room-trigger" aria-haspopup="dialog"
            aria-label={`Hóa đơn phòng ${row.roomName}`}
            onClick={(event) => {
              event.stopPropagation();
              event.currentTarget.focus({ preventScroll: true });
              setDetail({ id: row.id, open: true });
            }}><span className="table-room-name">{row.roomName}</span></Button>
          {row.buildingName && <span className="invoice-cell-note"> · {row.buildingName}</span>}
          {!wide && <>
            <div><Status row={row} /></div>
            {row.tenantName && <div className="invoice-cell-note">{row.tenantName}</div>}
          </>}
        </div>
      ),
    },
    { title: 'Người đại diện', responsive: ['xl'], render: (_, row) => row.tenantName ?? '—' },
    {
      title: 'Tổng tiền', align: 'right', width: wide ? 125 : '48%', className: 'money-num',
      render: (_, row) => (
        <>
          <Typography.Text strong>{formatVND(row.totalAmount)}</Typography.Text>
          {!wide && <>
            <Collected row={row} />
            <div className="invoice-cell-note">Hạn đóng {formatInvoiceDate(row.dueDate)}</div>
            {row.settledAt && <div className="invoice-cell-note">Thu đủ {formatInvoiceDate(row.settledAt)}</div>}
          </>}
        </>
      ),
    },
    { title: 'Đã thu', responsive: ['xl'], width: 122, align: 'right', className: 'money-num', render: (_, row) =>
      row.status === 'DRAFT' || row.status === 'CANCELLED' ? '—' : formatVND(row.paidAmount) },
    { title: 'Còn nợ', responsive: ['xl'], width: 122, align: 'right', className: 'money-num', render: (_, row) =>
      hasDebt(row) ? <span className={isInvoiceOverdue(row.dueDate) ? 'ledger-danger' : undefined}>{formatVND(row.totalAmount - row.paidAmount)}</span> : '—' },
    { title: 'Hạn đóng', responsive: ['xl'], width: 137, render: (_, row) => {
      const days = hasDebt(row) ? invoiceDaysOverdue(row.dueDate) : 0;
      return <span className={days > 0 ? 'ledger-danger' : undefined}>
        {formatInvoiceDate(row.dueDate).slice(0, 5)}{days > 0 && ` · trễ ${days} ngày`}
      </span>;
    } },
    { title: 'Trạng thái', responsive: ['xl'], width: 145, render: (_, row) => <Status row={row} /> },
  ];

  function countFor(key: InvoiceTab) {
    if (!stats) return undefined;
    if (key === 'ACTIVE') return stats.due + stats.draft + stats.paid;
    if (key === 'DUE') return stats.due;
    if (key === 'OVERDUE') return stats.overdue;
    if (key === 'PARTIAL') return stats.partial;
    if (key === 'DRAFT') return stats.draft;
    return key === 'PAID' ? stats.paid : stats.cancelled;
  }

  return (
    <div className="page-stack invoice-list-page">
      <PageHeading title="Hóa đơn" description={formatPeriod(period)}>
        <DatePicker aria-label="Kỳ hóa đơn" placeholder="Chọn tháng"
          picker="month" format="MM/YYYY" value={month} allowClear={false}
          onChange={(value) => changeFilters({ period: value?.format('YYYY-MM') })} />
        <Select aria-label="Tòa nhà" placeholder="Tất cả tòa nhà" allowClear className="invoice-building-filter"
          showSearch={{ optionFilterProp: 'label' }} value={buildingId} loading={buildings.isLoading}
          options={buildings.data?.map(({ id, name }) => ({ value: id, label: name }))}
          onChange={(value) => changeFilters({ buildingId: value === undefined ? undefined : String(value), floor: undefined, roomId: undefined })} />
        <Button icon={<DownloadOutlined />} loading={exportSheet.isPending} disabled={!result?.total || invoices.isPlaceholderData}
          onClick={() => exportSheet.mutate({ buildingId, period, status: tab, q: query || undefined, floor, roomId })}>Xuất Excel</Button>
        <Button onClick={() => setReconciling(true)}>Đối soát</Button>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setGenerating(true)}>Tạo hóa đơn</Button>
      </PageHeading>

      <Card>
        <div className="page-stack">
          <div className="invoice-toolbar">
            {buildingId !== undefined && <div className="invoice-building-control invoice-floor-control">
              <label htmlFor="invoice-floor">Tầng</label>
              <FloorSelect id="invoice-floor" buildingId={buildingId} value={floor}
                onChange={(next) => changeFilters({ floor: next === undefined ? undefined : String(next), roomId: undefined })} />
            </div>}
            {buildingId !== undefined && <div className="invoice-building-control">
              <label htmlFor="invoice-room">Phòng</label>
              <RoomSelect id="invoice-room" buildingId={buildingId} floor={floor} value={roomId} placeholder="Tất cả phòng"
                onChange={(next) => changeFilters({ roomId: next === undefined ? undefined : String(next) })} />
            </div>}
            <div className="invoice-period-control">
              <div className="invoice-period-stepper">
                <Button icon={<LeftOutlined />} aria-label="Tháng trước"
                  onClick={() => changeFilters({ period: month.subtract(1, 'month').format('YYYY-MM') })} />
                <Button icon={<RightOutlined />} aria-label="Tháng sau"
                  onClick={() => changeFilters({ period: month.add(1, 'month').format('YYYY-MM') })} />
              </div>
            </div>
            <Button onClick={() => setCronOpen(true)}>Tạo nháp tự động</Button>
          </div>

          {selectedBuilding?.waterBillingType === 'PER_PERSON' && (
            <Alert type="warning" showIcon title="Yêu cầu tính tiền nước theo m³ để tạo hóa đơn tự động."
              description={<Link to={{ pathname: '/buildings', search: billingSearch({ buildingId }).toString() }}>Mở bảng giá của tòa nhà</Link>} />
          )}
          {buildings.isError && <Alert type="error" title={getErrorMessage(buildings.error)} />}
          {run && progress && (
            <div aria-live="polite">
              <Typography.Text>{run.buildingName} · {formatPeriod(run.period)} · Đã phát hành {progress.issued}/{progress.total}</Typography.Text>
              <Progress percent={progress.done ? 100 : Math.min(99, Math.floor(progress.issued / Math.max(1, progress.total) * 100))}
                status={issueBulk.isError ? 'exception' : progress.done ? 'success' : 'active'} showInfo={false} />
              {issueBulk.isError && <Alert type="error" title={getErrorMessage(issueBulk.error)}
                action={<Button onClick={() => issueBulk.mutate(run)}>Thử lại lô lỗi</Button>} />}
            </div>
          )}
          <div>
          <div className="invoice-list-header">
            {screens.sm ? (
              <Tabs activeKey={tab} onChange={(status) => changeFilters({ status })} className="invoice-status-tabs"
                items={tabs.map(({ key, label }) => ({
                  key, label: <span className="invoice-tab-label">{label}
                    {stats && <Badge count={countFor(key)} overflowCount={99999} showZero color="var(--ant-color-fill-secondary)"
                      style={{ color: 'var(--ant-color-text-secondary)', boxShadow: 'none' }} />}
                  </span>,
                }))} />
            ) : (
              <Select aria-label="Trạng thái hóa đơn" className="invoice-status-select" value={tab}
                onChange={(status) => changeFilters({ status })}
                options={tabs.map(({ key, label }) => ({ value: key, label: stats ? `${label} (${countFor(key)})` : label }))} />
            )}
            <InvoiceSearch key={`${buildingId}:${period}`} value={query} onSearch={changeQuery} />
            {buildingId !== undefined && !!stats?.draft && (
              <Button loading={issueBulk.isPending} onClick={confirmIssue}>Phát hành tất cả nháp ({stats.draft})</Button>
            )}
          </div>

          {invoices.isError ? (
            <Alert type="error" title={getErrorMessage(invoices.error)} />
          ) : (
            <Table rowKey="id" size="small" tableLayout="fixed" columns={columns} dataSource={result?.rows ?? []}
              className="data-table" rowClassName="invoice-list-row"
              onRow={() => ({
                onClick: (event: MouseEvent<HTMLTableRowElement>) => {
                  event.currentTarget.querySelector<HTMLButtonElement>('.invoice-room-trigger')?.click();
                },
              })}
              loading={invoices.isFetching && !result?.rows.length}
              summary={wide && totals ? () => (
                <Table.Summary.Row className="invoice-ledger-total">
                  <Table.Summary.Cell index={0} colSpan={2}>{result?.total ?? 0} hóa đơn</Table.Summary.Cell>
                  <Table.Summary.Cell index={2} align="right">{formatVND(totals.invoiced)}</Table.Summary.Cell>
                  <Table.Summary.Cell index={3} align="right">{formatVND(totals.collected)}</Table.Summary.Cell>
                  <Table.Summary.Cell index={4} align="right"><span className={totals.remaining ? 'ledger-danger' : undefined}>{formatVND(totals.remaining)}</span></Table.Summary.Cell>
                  <Table.Summary.Cell index={5} colSpan={2} />
                </Table.Summary.Row>
              ) : undefined}
              footer={!wide && totals ? () => (
                <section className="invoice-summary" aria-label="Tổng tiền hóa đơn">
                  <Statistic title="Phải thu" value={formatVND(totals.invoiced)} className="money-num" />
                  <Statistic title="Đã thu" value={formatVND(totals.collected)} className="money-num" />
                  <Statistic title="Còn nợ" value={formatVND(totals.remaining)}
                    className={`money-num${totals.remaining > 0 ? ' invoice-summary-due' : ''}`} />
                </section>
              ) : undefined}
              pagination={{
                current: page, pageSize, total: result?.total ?? 0, simple: !screens.sm,
                pageSizeOptions: [5, 10], showSizeChanger: true,
                showQuickJumper: (result?.total ?? 0) > 100, hideOnSinglePage: (result?.total ?? 0) <= 5,
                showTotal: (total, [start, end]) => `Hiển thị ${start}–${end} / ${total} hóa đơn`,
                onChange: (next, size) => changeFilters({ page: size === pageSize ? String(next) : undefined, pageSize: String(size) }),
              }}
              locale={{
                emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={query || floor !== undefined || roomId !== undefined || tab !== 'ACTIVE'
                  ? 'Không có hóa đơn phù hợp.' : 'Chưa có hóa đơn cho tòa nhà và kỳ đã chọn.'} />,
              }} />
          )}
          </div>
        </div>
      </Card>

      {detail && <InvoiceDetail key={detail.id} id={String(detail.id)} overlay={{
        open: detail.open,
        onClose: () => setDetail({ ...detail, open: false }),
        afterClose: () => setDetail(undefined),
      }} />}
      {cronOpen && <CronRunsModal onClose={() => setCronOpen(false)} />}
      {reconciling && <PaymentReconciliation initialPeriod={period} onClose={() => setReconciling(false)} />}
      {generating && (
        <InvoiceGenerateModal period={period} buildingId={buildingId} buildings={buildings.data ?? []}
          onCreated={(createdPeriod, createdBuildingId) => setSearch(billingSearch({ buildingId: createdBuildingId, period: createdPeriod }), { replace: true })}
          onClose={() => setGenerating(false)} />
      )}
    </div>
  );
}
