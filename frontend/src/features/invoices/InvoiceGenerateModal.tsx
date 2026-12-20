import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DownOutlined, RightOutlined } from '@ant-design/icons';
import { Alert, App, Button, DatePicker, Grid, Modal, Select, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, type To } from 'react-router-dom';
import { getErrorMessage } from '../../api/client';
import { invoicesApi } from '../../api/invoices';
import type {
  Building, InvoiceGenerationInput, InvoiceIssue, InvoiceIssueCode, InvoiceIssueCounts, InvoicePreviewSummary,
} from '../../types';
import { billingSearch } from '../../utils/billingSearch';
import { formatVND } from '../../utils/format';

const PREFLIGHT_DEBOUNCE_MS = 400;

const buildingPricing = (issue: InvoiceIssue): To => ({ pathname: '/buildings', search: billingSearch({ buildingId: issue.building.id }).toString() });
const readings = (issue: InvoiceIssue, period: string): To => ({
  pathname: '/meter-readings', search: billingSearch({ buildingId: issue.building.id, period }).toString(),
});
const contract = (issue: InvoiceIssue): To => (issue.contractId ? `/contracts/${issue.contractId}` : '/contracts');

/** Nhãn ngắn, gần gũi với chủ trọ cho từng nhóm lý do. */
export const ISSUE_TITLES: Record<InvoiceIssueCode, string> = {
  INVALID_ELECTRICITY_TIERS: 'Chưa cài bảng giá điện',
  WATER_NOT_PER_M3: 'Tiền nước chưa tính theo số khối (m³)',
  INVALID_DUE_DAY: 'Ngày hạn đóng tiền chưa hợp lệ',
  NO_CONTRACT: 'Phòng trống (chưa cho thuê)',
  MULTIPLE_CONTRACTS: 'Đổi khách giữa tháng, thiếu chỉ số bàn giao',
  // Mã cũ: nay khách vào/trả phòng giữa tháng được tính theo ngày, chỉ còn trong lịch sử lượt chạy tự động.
  PARTIAL_PERIOD: 'Khách vào hoặc trả phòng giữa tháng',
  MISSING_READING: 'Chưa ghi số điện, nước tháng này',
  ALREADY_EXISTS: 'Đã có hóa đơn tháng này',
  INVALID_SERVICE: 'Hợp đồng có dịch vụ không thuộc tòa nhà',
  CALCULATION_ERROR: 'Không tính được tiền điện nước',
};

/** Cách khắc phục dễ hiểu và đường dẫn tới đúng trang xử lý. */
const ISSUE_FIXES: Record<InvoiceIssueCode, { hint: string; action: string; to: (issue: InvoiceIssue, period: string) => To }> = {
  INVALID_ELECTRICITY_TIERS: { hint: 'Mở cài đặt tòa nhà để nhập bảng giá điện.', action: 'Cài giá điện', to: buildingPricing },
  WATER_NOT_PER_M3: { hint: 'Đổi cách tính nước sang theo m³ để hệ thống tự tính.', action: 'Cài giá nước', to: buildingPricing },
  INVALID_DUE_DAY: { hint: 'Chọn ngày hạn đóng tiền từ ngày 1 đến ngày 28.', action: 'Sửa tòa nhà', to: () => '/buildings' },
  NO_CONTRACT: { hint: 'Phòng không có người thuê sẽ tự bỏ qua. Nếu thực tế đang có khách ở, hãy tạo hợp đồng.', action: 'Tạo hợp đồng', to: () => '/contracts' },
  MULTIPLE_CONTRACTS: {
    hint: 'Ghi chỉ số điện nước lúc trả phòng (khách cũ, khi kết thúc hợp đồng) và lúc nhận phòng (khách mới, trong hợp đồng) để tách tiền cho từng người.',
    action: 'Xem hợp đồng', to: contract,
  },
  PARTIAL_PERIOD: { hint: 'Kiểm tra lại ngày bắt đầu và kết thúc của hợp đồng.', action: 'Xem hợp đồng', to: contract },
  MISSING_READING: { hint: 'Ghi chỉ số điện, nước của tháng này rồi quay lại tạo hóa đơn.', action: 'Ghi số điện nước', to: readings },
  ALREADY_EXISTS: {
    hint: 'Phòng này đã có hóa đơn rồi. Muốn tạo lại thì hủy hóa đơn cũ trước.', action: 'Xem hóa đơn',
    to: (issue, period) => ({ pathname: '/invoices', search: billingSearch({ buildingId: issue.building.id, period }).toString() }),
  },
  INVALID_SERVICE: { hint: 'Mở hợp đồng để gỡ dịch vụ không thuộc tòa nhà này.', action: 'Xem hợp đồng', to: contract },
  CALCULATION_ERROR: { hint: 'Kiểm tra lại số điện, số nước và các khoản phí của phòng.', action: 'Ghi số điện nước', to: readings },
};

const place = ({ building, room }: { building: { name: string }; room: { name: string } | null }) =>
  room ? `${room.name} · ${building.name}` : `Tòa nhà ${building.name}`;

function buildInput(period: string, buildingId: number | undefined, roomIds: number[]): InvoiceGenerationInput {
  if (buildingId === undefined) return { scope: 'ALL_BUILDINGS', period };
  if (roomIds.length === 0) return { scope: 'BUILDING', buildingId, period };
  if (roomIds.length === 1) return { scope: 'ROOM', roomId: roomIds[0], period };
  return { scope: 'ROOMS', roomIds, period };
}

function serializeInput(input: InvoiceGenerationInput): string {
  if (input.scope === 'ALL_BUILDINGS') return `ALL:${input.period}`;
  if (input.scope === 'BUILDING') return `B:${input.buildingId}:${input.period}`;
  if (input.scope === 'ROOM') return `R:${input.roomId}:${input.period}`;
  return `RS:${input.roomIds.join(',')}:${input.period}`;
}

function IssueTable({ input, code, onNavigate }: { input: InvoiceGenerationInput; code: InvoiceIssueCode; onNavigate: () => void }) {
  const [page, setPage] = useState(1);
  const issues = useQuery({
    queryKey: ['invoices', 'preflight', input, code, page],
    queryFn: ({ signal }) => invoicesApi.preflightIssues(input, code, page, signal),
  });
  const period = input.period;
  const screens = Grid.useBreakpoint();
  const action = (issue: InvoiceIssue) => (
    <Link to={ISSUE_FIXES[issue.code].to(issue, period)} onClick={onNavigate}>{ISSUE_FIXES[issue.code].action}</Link>
  );
  // Màn hẹp: gộp link khắc phục vào cột lý do để không bóp chữ thành 3 cột.
  const columns: ColumnsType<InvoiceIssue> = [
    { title: 'Phòng / tòa nhà', width: screens.md ? '28%' : '36%', render: (_, issue) => place(issue) },
    {
      title: 'Chi tiết',
      render: (_, issue) => (
        <div style={{ overflowWrap: 'anywhere' }}>
          <div>{issue.message}</div>
          <Typography.Text type="secondary"><small>{ISSUE_FIXES[issue.code].hint}</small></Typography.Text>
          {!screens.md && <div>{action(issue)}</div>}
        </div>
      ),
    },
    ...(screens.md ? [{ title: 'Thao tác', width: 150, render: (_: unknown, issue: InvoiceIssue) => action(issue) }] : []),
  ];
  if (issues.isError) return <Alert type="error" title={getErrorMessage(issues.error)} />;
  return (
    <Table rowKey={(issue) => `${issue.code}-${issue.building.id}-${issue.room?.id ?? ''}-${issue.contractId ?? ''}`} size="small" tableLayout="fixed"
      columns={columns} dataSource={issues.data?.rows ?? []} loading={issues.isFetching}
      pagination={{ current: page, total: issues.data?.total, pageSize: 10, hideOnSinglePage: true, onChange: setPage }} />
  );
}

function ReadyTable({ input }: { input: InvoiceGenerationInput }) {
  const [page, setPage] = useState(1);
  const ready = useQuery({
    queryKey: ['invoices', 'preflight', input, 'READY', page],
    queryFn: ({ signal }) => invoicesApi.preflightReady(input, page, signal),
  });
  if (ready.isError) return <Alert type="error" title={getErrorMessage(ready.error)} />;
  return (
    <Table rowKey={({ contractId }) => contractId} size="small" tableLayout="fixed"
      loading={ready.isFetching} dataSource={ready.data?.rows ?? []}
      pagination={{ current: page, total: ready.data?.total, pageSize: 10, hideOnSinglePage: true, onChange: setPage }}
      columns={[
        { title: 'Phòng đủ điều kiện', render: (_, row) => place(row) },
        { title: 'Tổng dự kiến', dataIndex: 'totalAmount', align: 'right', className: 'money-num', render: formatVND },
      ]} />
  );
}

// Hai nhóm hệ thống tự bỏ qua, không chặn việc tạo hóa đơn.
const SKIPPED: InvoiceIssueCode[] = ['NO_CONTRACT', 'ALREADY_EXISTS'];
// Lỗi cấp tòa nhà được đếm theo tòa, còn lại theo phòng.
const BUILDING_LEVEL: InvoiceIssueCode[] = ['INVALID_ELECTRICITY_TIERS', 'WATER_NOT_PER_M3', 'INVALID_DUE_DAY'];

function countsByIssue(counts: InvoiceIssueCounts) {
  return (Object.keys(ISSUE_TITLES) as InvoiceIssueCode[]).flatMap((code) => {
    const count = counts[code];
    return count ? [{ code, count }] : [];
  });
}

function PreflightSummary({ data, input, groupBuilding, onNavigate }: {
  data: InvoicePreviewSummary; input: InvoiceGenerationInput; groupBuilding?: number; onNavigate: () => void;
}) {
  const [open, setOpen] = useState<string[]>([]);
  const byIssue = countsByIssue(data.issueCounts);
  const blocking = byIssue.filter(({ code }) => !SKIPPED.includes(code));
  const skipped = byIssue.filter(({ code }) => SKIPPED.includes(code));
  // Không dùng Collapse: link sửa nằm cạnh nút mở rộng, không lồng trong nút (WCAG 4.1.2).
  const row = (key: string, label: ReactNode, body: ReactNode, action?: ReactNode) => {
    const expanded = open.includes(key);
    return (
      <li key={key}>
        <div className="preflight-row">
          <Button type="text" icon={expanded ? <DownOutlined aria-hidden /> : <RightOutlined aria-hidden />} aria-expanded={expanded}
            onClick={() => setOpen(expanded ? open.filter((item) => item !== key) : [...open, key])}>{label}</Button>
          {action}
        </div>
        {expanded && <div className="preflight-row-body">{body}</div>}
      </li>
    );
  };
  const issueRow = ({ code, count }: { code: InvoiceIssueCode; count: number }, withAction: boolean) => row(code,
    <span><span>{ISSUE_TITLES[code]}</span> <Typography.Text type="secondary">· {count} {BUILDING_LEVEL.includes(code) ? 'tòa nhà' : 'phòng'}</Typography.Text></span>,
    <IssueTable input={input} code={code} onNavigate={onNavigate} />,
    // Link sửa cả nhóm trỏ tới tòa nhà đang chọn; chưa chọn tòa thì mở từng dòng để sửa.
    withAction && groupBuilding !== undefined && (
      <Link onClick={onNavigate}
        to={ISSUE_FIXES[code].to({ code, message: '', building: { id: groupBuilding, name: '' }, room: null, contractId: null }, input.period)}>
        {ISSUE_FIXES[code].action}
      </Link>
    ));
  return <div className="page-stack">
    {data.readyCount > 0 ? <ul className="preflight-list">{row('READY',
      <Typography.Text strong>{data.readyCount} phòng sẵn sàng · tổng dự kiến {formatVND(data.totalAmount)}</Typography.Text>,
      <ReadyTable input={input} />)}</ul>
      : <Typography.Text strong>Chưa có phòng nào sẵn sàng tạo hóa đơn</Typography.Text>}
    {blocking.length > 0 && <section className="page-stack" aria-label="Cần xử lý">
      <Typography.Text strong>Cần xử lý trước khi tạo hóa đơn</Typography.Text>
      <ul className="preflight-list">{blocking.map((item) => issueRow(item, true))}</ul>
    </section>}
    {skipped.length > 0 && <section className="page-stack" aria-label="Tự bỏ qua">
      <Typography.Text type="secondary">Tự bỏ qua, không cần làm gì</Typography.Text>
      <ul className="preflight-list">{skipped.map((item) => issueRow(item, false))}</ul>
    </section>}
  </div>;
}

interface Props {
  period: string;
  buildingId?: number;
  buildings: Building[];
  onCreated: (period: string, buildingId?: number) => void;
  onClose: () => void;
}

/** Chọn kỳ, tòa nhà, phòng → kiểm tra điều kiện tóm tắt → tạo nháp → xem kết quả. Mount mới mỗi lần mở. */
export function InvoiceGenerateModal({ period: initialPeriod, buildingId: initialBuilding, buildings, onCreated, onClose }: Props) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState(initialPeriod);
  const [buildingId, setBuildingId] = useState<number | undefined>(initialBuilding);
  const [roomIds, setRoomIds] = useState<number[]>([]);
  const [result, setResult] = useState<{ created: number; issueCounts: InvoiceIssueCounts } | null>(null);

  const input = useMemo(() => buildInput(period, buildingId, roomIds), [period, buildingId, roomIds]);
  const inputKey = useMemo(() => serializeInput(input), [input]);
  const [debouncedInput, setDebouncedInput] = useState<InvoiceGenerationInput>(input);
  const debouncedKey = useMemo(() => serializeInput(debouncedInput), [debouncedInput]);
  const isDebouncing = inputKey !== debouncedKey;

  useEffect(() => {
    if (!isDebouncing) return undefined;
    const timer = setTimeout(() => setDebouncedInput(input), PREFLIGHT_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [input, isDebouncing]);

  const [roomQuery, setRoomQuery] = useState('');
  const [roomSearch, setRoomSearch] = useState('');
  const [selectedRooms, setSelectedRooms] = useState<{ value: number; label: string }[]>([]);
  useEffect(() => {
    const timer = setTimeout(() => setRoomSearch(roomQuery.trim().slice(0, 100)), 250);
    return () => clearTimeout(timer);
  }, [roomQuery]);

  const rooms = useQuery({
    queryKey: ['invoices', 'room-options', buildingId, roomSearch],
    queryFn: ({ signal }) => invoicesApi.roomOptions(buildingId!, roomSearch, signal),
    enabled: buildingId !== undefined,
  });

  const preflight = useQuery({
    queryKey: ['invoices', 'preflight', debouncedInput],
    queryFn: ({ signal }) => invoicesApi.preflight(debouncedInput, signal),
    enabled: result === null,
    staleTime: 30_000,
  });

  const generate = useMutation({
    mutationFn: invoicesApi.generate,
    onSuccess: (data) => {
      setResult(data);
      onCreated(debouncedInput.period, buildingId);
      return queryClient.invalidateQueries({ queryKey: ['invoices', 'list'] });
    },
    onError: (error) => {
      message.error(getErrorMessage(error));
      void preflight.refetch();
    },
  });

  const isInitialLoading = preflight.isPending && !preflight.data;
  const isRefreshing = isDebouncing || preflight.isFetching;
  const eligibleCount = preflight.data?.readyCount ?? 0;

  let primaryLabel: string;
  if (isInitialLoading) primaryLabel = 'Đang kiểm tra…';
  else if (eligibleCount === 0) primaryLabel = 'Tạo hóa đơn nháp';
  else primaryLabel = `Tạo ${eligibleCount} hóa đơn nháp`;

  const primaryDisabled = isInitialLoading || isRefreshing || preflight.isError || eligibleCount === 0;
  const resultIssues = countsByIssue(result?.issueCounts ?? {});
  const skippedCount = resultIssues.reduce((sum, { count }) => sum + count, 0);

  return (
    <Modal
      open
      width={720}
      title="Tạo hóa đơn"
      onCancel={onClose}
      styles={{ body: { maxHeight: 'calc(100vh - 220px)', overflowY: 'auto' } }}
      footer={result ? <Button type="primary" onClick={onClose}>Đóng</Button> : (
        <>
          <Button onClick={onClose}>Hủy</Button>
          <Button type="primary" disabled={primaryDisabled} loading={generate.isPending}
            onClick={() => generate.mutate(debouncedInput)}>
            {primaryLabel}
          </Button>
        </>
      )}
    >
      {result ? (
        <div className="page-stack">
          <Alert showIcon type={result.created ? 'success' : 'info'}
            title={`Đã tạo ${result.created} hóa đơn nháp · Bỏ qua ${skippedCount} mục`}
            description={result.created ? 'Mở từng hóa đơn để kiểm tra lại rồi bấm phát hành cho khách.' : undefined} />
          {skippedCount > 0 && (
            <div className="preflight-surface">
              <ul>
                {resultIssues.map(({ code, count }) => (
                  <li key={code}>{ISSUE_TITLES[code]} · {count}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="page-stack">
          <div className="field-row">
            <div>
              <label className="required-label" htmlFor="generate-period">Kỳ hóa đơn</label>
              <DatePicker
                id="generate-period"
                picker="month"
                format="MM/YYYY"
                allowClear={false}
                value={dayjs(`${period}-01`)}
                onChange={(value) => value && setPeriod(value.format('YYYY-MM'))}
              />
            </div>
            <div className="field-row-wide">
              <label htmlFor="generate-building">Tòa nhà</label>
              <Select
                id="generate-building"
                value={buildingId}
                allowClear
                placeholder="Tất cả tòa nhà"
                onChange={(value) => { setBuildingId(value); setRoomIds([]); setSelectedRooms([]); setRoomQuery(''); setRoomSearch(''); }}
                options={buildings.map(({ id, name }) => ({ value: id, label: name }))}
              />
            </div>
            <div className="field-row-wide">
              <label htmlFor="generate-rooms">Phòng</label>
              <Select
                id="generate-rooms"
                mode="multiple"
                placeholder={buildingId === undefined ? 'Chọn tòa nhà trước để chọn phòng' : 'Tất cả phòng'}
                disabled={buildingId === undefined}
                value={roomIds}
                onChange={(values, options) => {
                  setRoomIds(values);
                  if (Array.isArray(options)) setSelectedRooms(options);
                }}
                loading={rooms.isLoading}
                showSearch={{ filterOption: false, onSearch: setRoomQuery }}
                maxCount={500}
                maxTagCount="responsive"
                notFoundContent="Không tìm thấy phòng"
                options={Array.from(new Map([
                  ...selectedRooms, ...(rooms.data ?? []).map(({ id, name }) => ({ value: id, label: name })),
                ].map((option) => [option.value, option])).values())}
              />
            </div>
          </div>
          {isInitialLoading && (
            <Typography.Text type="secondary">Đang kiểm tra các phòng đủ điều kiện…</Typography.Text>
          )}
          {preflight.isError && <Alert showIcon type="error" title={getErrorMessage(preflight.error)} />}
          {preflight.data && (
            <PreflightSummary
              key={debouncedKey}
              data={preflight.data}
              input={debouncedInput}
              groupBuilding={buildingId}
              onNavigate={onClose}
            />
          )}
        </div>
      )}
    </Modal>
  );
}
