import { LeftOutlined, PlusOutlined, RightOutlined, SearchOutlined } from '@ant-design/icons';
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
import type { InvoiceIssueProgress, InvoiceListRow } from '../../types';
import { billingSearch, readBillingSearch } from '../../utils/billingSearch';
import { formatPeriod, formatVND } from '../../utils/format';
import { formatInvoiceDate, isInvoiceOverdue } from './invoiceDates';
import { InvoiceDetail } from './InvoiceDetailPage';
import { InvoiceGenerateModal } from './InvoiceGenerateModal';

const tabs = [
  { key: 'ACTIVE', label: 'Đang hiệu lực' },
  { key: 'DUE', label: 'Cần thu' },
  { key: 'DRAFT', label: 'Nháp' },
  { key: 'PAID', label: 'Đã đóng' },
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
  return <Input allowClear prefix={<SearchOutlined />} placeholder="Tìm mã phòng, khách thuê…"
    aria-label="Tìm phòng hoặc khách thuê" maxLength={100} value={input}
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
  const { buildingId, period } = readBillingSearch(search);
  const ready = buildingId !== undefined && period !== undefined;
  const currentMonth = dayjs().format('YYYY-MM');
  const month = period ? dayjs(`${period}-01`) : null;
  const tab = tabs.find(({ key }) => key === search.get('status'))?.key ?? 'ACTIVE';
  const query = search.get('q')?.trim().slice(0, 100) ?? '';
  const floorParam = search.get('floor');
  const floor = floorParam === 'unset' ? floorParam : unsignedInt(floorParam);
  const page = unsignedInt(search.get('page')) || 1;
  const pageSize = search.get('pageSize') === '50' ? 50 : 25;
  const filters = ready ? { buildingId, period, status: tab, q: query || undefined, floor, page, pageSize } satisfies InvoiceFilters : undefined;
  const [generating, setGenerating] = useState(false);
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
    enabled: filters !== undefined,
    queryFn: ({ signal }) => invoicesApi.list(filters!, signal),
    staleTime: 10_000,
    gcTime: 60_000,
    placeholderData: (previous, previousQuery) => {
      const previousFilters = previousQuery?.queryKey[2] as InvoiceFilters | undefined;
      if (!previous || !filters || previousFilters?.buildingId !== filters.buildingId || previousFilters.period !== filters.period) return;
      const sameFilter = previousFilters.status === filters.status && previousFilters.floor === filters.floor && previousFilters.q === filters.q;
      return { ...previous, rows: [], total: sameFilter ? previous.total : 0 };
    },
  });
  const result = invoices.data;
  const stats = result?.summary;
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
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['invoices', 'list'] }),
  });

  function confirmIssue() {
    if (!filters || !stats?.draft) return;
    const buildingName = selectedBuilding?.name ?? 'tòa nhà đã chọn';
    modal.confirm({
      title: 'Phát hành tất cả hóa đơn nháp?',
      content: `Phát hành ${stats.draft} hóa đơn nháp của ${buildingName}, ${formatPeriod(filters.period).toLowerCase()}.`,
      okText: 'Phát hành',
      cancelText: 'Để sau',
      onOk: () => {
        const nextRun = { buildingId: filters.buildingId, period: filters.period, buildingName, runId: crypto.randomUUID() };
        setRun(nextRun);
        setProgress({ total: stats.draft, issued: 0, done: false });
        issueBulk.mutate(nextRun);
      },
    });
  }

  const columns: ColumnsType<InvoiceListRow> = [
    {
      title: 'Phòng',
      width: screens.xl ? '8%' : undefined,
      render: (_, row) => (
        <div className="invoice-cell-identity">
          <Button type="link" size="small" className="invoice-room-trigger" aria-haspopup="dialog"
            aria-label={`Hóa đơn phòng ${row.roomName}`}
            onClick={(event) => {
              event.stopPropagation();
              event.currentTarget.focus({ preventScroll: true });
              setDetail({ id: row.id, open: true });
            }}><strong>{row.roomName}</strong></Button>
          {!screens.xl && <div className="invoice-cell-note">
            {row.tenantName && <div>{row.tenantName}</div>}
            <div>Mã {row.paymentCode}</div>
            <div>Ngày tạo {formatInvoiceDate(row.createdAt)}</div>
          </div>}
        </div>
      ),
    },
    { title: 'Mã hóa đơn', responsive: ['xl'], width: '15%', dataIndex: 'paymentCode', className: 'invoice-cell-identity' },
    { title: 'Khách thuê', responsive: ['xl'], width: '14%', className: 'invoice-cell-identity', render: (_, row) => row.tenantName ?? '—' },
    {
      title: 'Tổng tiền', align: 'right', width: screens.xl ? '15%' : '53%', className: 'money-num',
      render: (_, row) => (
        <>
          <Typography.Text strong>{formatVND(row.totalAmount)}</Typography.Text>
          <Collected row={row} />
          {!screens.xl && <>
            <div className="invoice-cell-note">Hạn đóng {formatInvoiceDate(row.dueDate)}</div>
            {row.settledAt && <div className="invoice-cell-note">Thu đủ {formatInvoiceDate(row.settledAt)}</div>}
            <Status row={row} />
          </>}
        </>
      ),
    },
    { title: 'Ngày tạo', responsive: ['xl'], width: '12%', align: 'center', dataIndex: 'createdAt', render: formatInvoiceDate },
    { title: 'Hạn đóng', responsive: ['xl'], width: '12%', align: 'center', dataIndex: 'dueDate', render: formatInvoiceDate },
    { title: 'Ngày thu đủ', responsive: ['xl'], width: '12%', align: 'center', render: (_, row) => row.settledAt ? formatInvoiceDate(row.settledAt) : '—' },
    { title: 'Trạng thái', responsive: ['xl'], width: '12%', align: 'center', render: (_, row) => <Status row={row} /> },
  ];

  function countFor(key: InvoiceTab) {
    if (!stats) return undefined;
    if (key === 'ACTIVE') return stats.due + stats.draft + stats.paid;
    if (key === 'DUE') return stats.due;
    if (key === 'DRAFT') return stats.draft;
    return key === 'PAID' ? stats.paid : stats.cancelled;
  }

  return (
    <div className="page-stack invoice-list-page">
      <PageHeading title="Hóa đơn">
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setGenerating(true)}>Tạo hóa đơn</Button>
      </PageHeading>

      <Card>
        <div className="page-stack">
          <div className="invoice-toolbar">
            <div className="invoice-building-control">
              <label htmlFor="invoice-building">Tòa nhà</label>
              <Select id="invoice-building" aria-label="Tòa nhà" placeholder="Chọn tòa nhà" allowClear
                showSearch={{ optionFilterProp: 'label' }} value={buildingId} loading={buildings.isLoading}
                options={buildings.data?.map(({ id, name }) => ({ value: id, label: name }))}
                onChange={(value) => changeFilters({ buildingId: value === undefined ? undefined : String(value), floor: undefined })} />
            </div>
            <div className="invoice-period-control">
              <label htmlFor="invoice-period">Kỳ hóa đơn</label>
              <div className="invoice-period-stepper">
                <Button icon={<LeftOutlined />} aria-label="Tháng trước" disabled={!month}
                  onClick={() => changeFilters({ period: month?.subtract(1, 'month').format('YYYY-MM') })} />
                <DatePicker id="invoice-period" aria-label="Kỳ hóa đơn" placeholder="Chọn tháng"
                  picker="month" format="MM/YYYY" value={month}
                  onChange={(value) => changeFilters({ period: value?.format('YYYY-MM') })} />
                <Button icon={<RightOutlined />} aria-label="Tháng sau" disabled={!month}
                  onClick={() => changeFilters({ period: month?.add(1, 'month').format('YYYY-MM') })} />
              </div>
            </div>
            {ready && <div className="invoice-bulk-control">
              <Button disabled={!stats?.draft} loading={issueBulk.isPending} onClick={confirmIssue}>
                Phát hành tất cả nháp{stats?.draft ? ` (${stats.draft})` : ''}
              </Button>
            </div>}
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
          {stats && (
            <div className="invoice-summary">
              <Statistic title="Tổng tiền đã phát hành" value={formatVND(stats.invoiced)} className="money-num" />
              <Statistic title="Đã thu" value={formatVND(stats.collected)} className="money-num" />
              <Statistic title="Còn phải thu" value={formatVND(stats.remaining)}
                className={`money-num${stats.remaining > 0 ? ' invoice-summary-due' : ''}`} />
            </div>
          )}
        </div>
      </Card>

      {ready ? (
        <Card title={`${selectedBuilding?.name ?? 'Hóa đơn'} · ${formatPeriod(period)}`}>
          <div className="invoice-list-header">
            {screens.sm ? (
              <Tabs activeKey={tab} onChange={(status) => changeFilters({ status })} className="invoice-status-tabs"
                items={tabs.map(({ key, label }) => ({
                  key, label: <span className="invoice-tab-label">{label}
                    {stats && <Badge count={countFor(key)} overflowCount={99999} showZero
                      color="var(--ant-color-fill-secondary, #e5e7eb)"
                      style={{ color: 'var(--ant-color-text-secondary, #3d4654)', boxShadow: 'none' }} />}
                  </span>,
                }))} />
            ) : (
              <Select aria-label="Trạng thái hóa đơn" className="invoice-status-select" value={tab}
                onChange={(status) => changeFilters({ status })}
                options={tabs.map(({ key, label }) => ({ value: key, label: stats ? `${label} (${countFor(key)})` : label }))} />
            )}
            {((stats?.floors.length ?? 0) > 1 || floor !== undefined) && <Select aria-label="Tầng" placeholder="Tất cả tầng"
              allowClear value={floor} onChange={(value) => changeFilters({ floor: value === undefined ? undefined : String(value) })}
              options={stats?.floors.map((value) => ({ value: value ?? 'unset', label: value === null ? 'Chưa gán tầng' : `Tầng ${value}` }))} />}
            <InvoiceSearch key={`${buildingId}:${period}`} value={query} onSearch={changeQuery} />
          </div>

          {invoices.isError ? (
            <Alert type="error" title={getErrorMessage(invoices.error)} />
          ) : (
            <Table rowKey="id" size="small" tableLayout="fixed" columns={columns} dataSource={result?.rows ?? []}
              rowClassName="invoice-list-row"
              onRow={() => ({
                onClick: (event: MouseEvent<HTMLTableRowElement>) => {
                  event.currentTarget.querySelector<HTMLButtonElement>('.invoice-room-trigger')?.click();
                },
              })}
              loading={invoices.isFetching && !result?.rows.length}
              pagination={{
                current: page, pageSize, total: result?.total ?? 0,
                pageSizeOptions: [25, 50], showSizeChanger: (result?.total ?? 0) > 25,
                showQuickJumper: (result?.total ?? 0) > 100, hideOnSinglePage: true,
                showTotal: (total, [start, end]) => `Hiển thị ${start}–${end} / ${total} hóa đơn`,
                onChange: (next, size) => changeFilters({ page: size === pageSize ? String(next) : undefined, pageSize: String(size) }),
              }}
              locale={{
                emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={query || floor !== undefined || tab !== 'ACTIVE'
                  ? 'Không có hóa đơn phù hợp.' : 'Chưa có hóa đơn cho tòa nhà và kỳ đã chọn.'} />,
              }} />
          )}
        </Card>
      ) : (
        <Card><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chọn tòa nhà và kỳ hóa đơn để xem danh sách." /></Card>
      )}

      {detail && <InvoiceDetail key={detail.id} id={String(detail.id)} overlay={{
        open: detail.open,
        onClose: () => setDetail({ ...detail, open: false }),
        afterClose: () => setDetail(undefined),
      }} />}
      {generating && (
        <InvoiceGenerateModal period={period ?? currentMonth} buildingId={buildingId} buildings={buildings.data ?? []}
          onCreated={(createdPeriod, createdBuildingId) => setSearch(billingSearch({ buildingId: createdBuildingId, period: createdPeriod }), { replace: true })}
          onClose={() => setGenerating(false)} />
      )}
    </div>
  );
}
