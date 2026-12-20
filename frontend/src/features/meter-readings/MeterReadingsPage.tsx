/** Trang nhập nhanh điện nước theo tòa nhà/tháng; điều phối truy vấn, bản nháp và lưu hàng loạt. */
import { ArrowLeftOutlined, ArrowRightOutlined, SearchOutlined, SettingOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, DatePicker, Empty, Grid, Input, Pagination, Segmented, Select, Skeleton, Table, Tag, Tooltip, Typography } from 'antd';
import type { TableColumnsType } from 'antd';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Link, useSearchParams } from 'react-router-dom';
import { buildingsApi } from '../../api/buildings';
import { getErrorMessage } from '../../api/client';
import { meterApi, type MeterRow } from '../../api/meter-readings';
import { PageHeading } from '../../components/PageHeading';
import { useOnline } from '../../pwa/PwaStatus';
import { billingSearch, readBillingSearch } from '../../utils/billingSearch';
import { formatPeriod } from '../../utils/format';
import { ConsumptionCell, ReadingInputCell } from './MeterReadingCells';
import { useScopedMeterReadings } from './useScopedMeterReadings';
import {
  isReadingValid,
  prepareRows,
  READING_FIELDS,
  toReading,
  type EditableMeterRow,
  type MeterKind,
  type ReadingField,
} from './meterReadings.utils';

const pageSize = 10;

function floorLabel(floor: number | null | undefined) {
  return floor == null ? 'Chưa gán tầng' : `Tầng ${floor}`;
}

const dayInPeriod = (date: string | null, period: string) => (date && dayjs(date).format('YYYY-MM') === period ? dayjs(date) : null);
const handoverText = (electric: number | null, water: number | null) =>
  (electric == null || water == null ? 'chưa ghi chỉ số bàn giao, hóa đơn sẽ dùng chỉ số đầu/cuối kỳ nhập ở đây'
    : `chỉ số bàn giao: điện ${electric}, nước ${water} (hóa đơn dùng số này)`);

/** Nhắc khách vào/trả phòng giữa tháng: tiền phòng tính theo ngày, điện nước theo chỉ số bàn giao trên hợp đồng. */
function StayTags({ row, period }: { row: MeterRow; period: string }) {
  const firstDay = `${period}-01`;
  const tags = (row.contracts ?? []).flatMap((contract) => {
    const start = dayInPeriod(contract.startDate, period);
    const end = dayInPeriod(contract.endDate, period);
    const lastDay = dayjs(firstDay).endOf('month').format('YYYY-MM-DD');
    return [
      start && start.format('YYYY-MM-DD') !== firstDay && (
        <Tooltip key={`in-${contract.id}`} title={`Khách vào ở giữa tháng: ${handoverText(contract.moveInElectric, contract.moveInWater)}.`}>
          <Tag color={contract.moveInElectric == null ? 'gold' : 'blue'}>Vào ở {start.format('DD/MM')}</Tag>
        </Tooltip>
      ),
      end && end.format('YYYY-MM-DD') !== lastDay && (
        <Tooltip key={`out-${contract.id}`} title={`Khách trả phòng giữa tháng: ${handoverText(contract.moveOutElectric, contract.moveOutWater)}.`}>
          <Tag color={contract.moveOutElectric == null ? 'gold' : 'blue'}>Trả phòng {end.format('DD/MM')}</Tag>
        </Tooltip>
      ),
    ].filter(Boolean);
  });
  return tags.length ? <>{tags}</> : null;
}

/** Kết nối dữ liệu API với bảng nhập, bộ lọc và phản hồi lưu cho chủ nhà. */
export default function MeterReadingsPage() {
  const { message } = App.useApp();
  const screens = Grid.useBreakpoint();
  const online = useOnline();
  const [search, setSearch] = useSearchParams();
  const { buildingId, period = dayjs().format('YYYY-MM') } = readBillingSearch(search);
  const buildingsQuery = useQuery({ queryKey: ['buildings'], queryFn: buildingsApi.list });
  const { drafts, fieldErrors, error: saveError, isSaving, updateReading, saveReadings } = useScopedMeterReadings(buildingId, period, {
    onSaved: (saved) => {
      const building = buildingsQuery.data?.find(({ id }) => id === saved.buildingId)?.name ?? 'tòa nhà';
      message.success(`Đã lưu chỉ số ${building}, ${formatPeriod(saved.period).toLowerCase()}`);
    },
    onError: (error) => message.error(getErrorMessage(error)),
  });

  // Cache tách theo tòa nhà và tháng; chỉ tự tải khi đã chọn tòa nhà.
  const readingsQuery = useQuery({
    queryKey: ['meter-readings', buildingId, period],
    queryFn: () => {
      if (buildingId === undefined) throw new Error('Vui lòng chọn tòa nhà');
      return meterApi.list(buildingId, period);
    },
    enabled: Boolean(buildingId),
  });

  const rows = prepareRows(readingsQuery.data ?? [], drafts);
  const floors = [...new Set(rows.map(({ room }) => room.floor ?? null))];
  const floorOptions = floors.filter((floor) => floor !== null).sort((a, b) => a - b);
  const selectedFloor = search.get('floor') ?? '';
  const roomQuery = search.get('q') ?? '';
  const query = roomQuery.trim().toLocaleLowerCase('vi');
  const state = search.get('state') ?? '';
  const filtered = Boolean(selectedFloor || query || state);
  const matchingRows = rows.filter((row) => {
    if (selectedFloor && String(row.room.floor ?? 'unset') !== selectedFloor) return false;
    if (!row.room.name.toLocaleLowerCase('vi').includes(query)) return false;
    if (state === 'locked') return row.locked;
    // Giữ phòng trong kết quả khi đang nhập. Trạng thái chỉ đổi sau khi lưu.
    const saved = row.current && isReadingValid({ ...row, values: row.current });
    if (state === 'saved') return !row.locked && saved;
    // Phòng có bản nháp chưa lưu cũng cần xử lý, nên không biến mất khi đang gõ.
    if (state === 'needs') return !row.locked && (!saved || Boolean(drafts[row.room.id]));
    return true;
  });
  const lastPage = Math.max(1, Math.ceil(matchingRows.length / pageSize));
  const page = Math.min(lastPage, Math.max(1, Number.parseInt(search.get('page') ?? '', 10) || 1));
  const offset = (page - 1) * pageSize;
  const pageRows = matchingRows.slice(offset, offset + pageSize);
  const walking = screens.lg === false && search.get('mode') === 'walk';
  const roomIndex = Math.min(matchingRows.length - 1, Math.max(0, Number.parseInt(search.get('room') ?? '', 10) || 0));
  const displayedRows = walking ? matchingRows.slice(roomIndex, roomIndex + 1) : pageRows;
  const editableRows = matchingRows.filter((row) => !row.locked);
  const incompleteCount = editableRows.filter((row) => !isReadingValid(row)).length;
  const totalDrafts = Object.keys(drafts).length;
  const canSave =
    Boolean(buildingId) &&
    online &&
    editableRows.length > 0 &&
    incompleteCount === 0 &&
    !readingsQuery.isFetching &&
    !readingsQuery.isError &&
    !isSaving;
  const readyForInvoice = rows.length > 0 && !isSaving && !readingsQuery.isFetching
    && rows.every((row) => row.locked || (row.current && !drafts[row.room.id] && isReadingValid(row)));
  const hasError = readingsQuery.isError || buildingsQuery.isError;
  const loading = buildingsQuery.isLoading || (buildingId !== undefined && readingsQuery.isPending);
  const saveHint = !online ? 'Kết nối mạng để lưu chỉ số.' : [
    incompleteCount > 0 ? `${incompleteCount} phòng thiếu hoặc sai chỉ số` : `Lưu ${editableRows.length} phòng trên mọi trang`,
    totalDrafts > 0 && `${totalDrafts} phòng chưa lưu`,
  ].filter(Boolean).join(' · ');

  function changeList(key: 'floor' | 'q' | 'state' | 'page' | 'mode' | 'room', value: string) {
    const next = new URLSearchParams(search);
    if (key !== 'page' && key !== 'room') {
      next.delete('page');
      next.delete('room');
    }
    if (value) next.set(key, value);
    else next.delete(key);
    setSearch(next, { replace: true });
  }

  function changeScope(nextBuildingId = buildingId, nextPeriod = period) {
    const next = billingSearch({ buildingId: nextBuildingId, period: nextPeriod });
    if (walking) next.set('mode', 'walk');
    setSearch(next, { replace: true });
  }

  /** Tải lại cả danh sách tòa nhà và bảng chỉ số khi truy vấn thất bại. */
  function retryLoading() {
    void buildingsQuery.refetch();
    if (buildingId !== undefined) void readingsQuery.refetch();
  }

  function renderInput(row: EditableMeterRow, field: ReadingField, showLabel = false) {
    return (
      <ReadingInputCell key={field} row={row} field={field} showLabel={showLabel}
        serverError={fieldErrors[row.room.id]?.[field]} onChange={updateReading} />
    );
  }

  function meterColumns(title: string, kind: MeterKind): TableColumnsType<EditableMeterRow>[number] {
    return {
      title,
      align: 'center',
      children: [
        { title: 'Đầu kỳ', width: 116, align: 'right', render: (_, row) => renderInput(row, `${kind}Start`) },
        { title: 'Cuối kỳ', width: 116, align: 'right', render: (_, row) => renderInput(row, `${kind}End`) },
        { title: 'Đã dùng', width: 112, align: 'right', render: (_, row) => <ConsumptionCell row={row} kind={kind} /> },
      ],
    };
  }

  const columns: TableColumnsType<EditableMeterRow> = [
    {
      title: 'Phòng',
      width: 132,
      render: (_, row) => (
        <div className="reading-room-cell">
          <span><Typography.Text strong>{row.room.name}</Typography.Text>
            <Typography.Text type="secondary"> · {floorLabel(row.room.floor)}</Typography.Text></span>
          {row.locked && <Tag>Đã khóa</Tag>}
          <StayTags row={row} period={period} />
        </div>
      ),
    },
    meterColumns('Điện (kWh)', 'electric'),
    meterColumns('Nước (m³)', 'water'),
  ];

  return (
    <section className="page-stack">
      <PageHeading title="Ghi chỉ số điện nước"
        description="Nhập chỉ số đầu kỳ và cuối kỳ để tính tiền điện, nước khi lập hóa đơn.">
        <Link className="page-action-link" to={{ pathname: '/buildings', search: billingSearch({ buildingId }).toString() }}>
          <SettingOutlined aria-hidden /> {buildingId ? 'Tùy chỉnh giá điện nước' : 'Đặt giá trong Tòa nhà'}
        </Link>
      </PageHeading>
      <Card>
        <div className="reading-list">
          <div className="field-row reading-filters">
            <div>
              <label className="required-label" htmlFor="reading-building">Tòa nhà</label>
              <Select id="reading-building" aria-label="Tòa nhà" placeholder="Chọn tòa nhà" value={buildingId}
                loading={buildingsQuery.isLoading}
                options={buildingsQuery.data?.map(({ id, name }) => ({ value: id, label: name }))}
                onChange={(value) => changeScope(value)} />
            </div>
            <div>
              <label className="required-label" htmlFor="reading-period">Tháng ghi chỉ số</label>
              <DatePicker id="reading-period" aria-label="Tháng ghi chỉ số" picker="month" format="MM/YYYY"
                allowClear={false} value={dayjs(`${period}-01`)} onChange={(date) => {
                  if (date) changeScope(buildingId, date.format('YYYY-MM'));
                }} />
            </div>
            {rows.length > 0 && <>
              <div>
                <label htmlFor="reading-room-search">Tìm phòng</label>
                <Input id="reading-room-search" allowClear prefix={<SearchOutlined aria-hidden />} placeholder="Ví dụ P101"
                  maxLength={100} value={roomQuery} onChange={(event) => changeList('q', event.target.value)} />
              </div>
              <div>
                <label htmlFor="reading-floor">Tầng</label>
                <Select id="reading-floor" aria-label="Tầng" value={selectedFloor}
                  onChange={(value) => changeList('floor', value)} options={[
                    { value: '', label: 'Tất cả tầng' },
                    ...floorOptions.map((floor) => ({ value: String(floor), label: floorLabel(floor) })),
                    ...(floors.includes(null) ? [{ value: 'unset', label: floorLabel(null) }] : []),
                  ]} />
              </div>
              <div>
                <label htmlFor="reading-status">Trạng thái</label>
                <Select id="reading-status" aria-label="Trạng thái" value={state}
                  onChange={(value) => changeList('state', value)} options={[
                    { value: '', label: 'Tất cả trạng thái' }, { value: 'needs', label: 'Cần nhập hoặc sửa' },
                    { value: 'saved', label: 'Đã nhập' }, { value: 'locked', label: 'Đã khóa' },
                  ]} />
              </div>
            </>}
          </div>
          {hasError && (
            <Alert type="error" title="Không tải được dữ liệu" action={<Button onClick={retryLoading}>Thử lại</Button>} />
          )}
          {!hasError && loading && <Skeleton active title={false} />}
          {!hasError && !loading && rows.length === 0 && (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={
              buildingId ? `Chưa có phòng có hợp đồng trong ${formatPeriod(period).toLowerCase()}.`
              : buildingsQuery.data?.length ? 'Chọn tòa nhà và tháng để xem các phòng cần ghi chỉ số.'
                : 'Thêm tòa nhà và phòng cho thuê để bắt đầu ghi chỉ số.'
            }>
              {buildingId ? <Link to="/contracts">Xem hợp đồng</Link>
                : !buildingsQuery.data?.length && <Link to="/buildings">Mở trang Tòa nhà</Link>}
            </Empty>
          )}
          {!hasError && rows.length > 0 && <>
            {screens.lg === false && <Segmented block aria-label="Cách ghi chỉ số"
              options={[{ value: 'list', label: 'Danh sách phòng' }, { value: 'walk', label: 'Đi ghi số' }]}
              value={walking ? 'walk' : 'list'} onChange={(mode) => changeList('mode', mode === 'walk' ? mode : '')} />}
            <Typography.Text type="secondary" role="status">
              {matchingRows.length} phòng{filtered && ` / ${rows.length} phòng trong kỳ`}
            </Typography.Text>
            {saveError && <Alert type="error" showIcon title={saveError} />}
            {pageRows.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không có phòng phù hợp.">
                <Button onClick={() => changeScope()}>Xóa bộ lọc</Button>
              </Empty>
            ) : screens.lg === false ? (
              <>
                <div className="reading-room-grid" data-meter-grid>
                  {displayedRows.map((row) => (
                    <Card key={row.room.id} size="small" type="inner" title={`${row.room.name} · ${floorLabel(row.room.floor)}`}
                      extra={<>{row.locked && <Tag>Đã khóa</Tag>}<StayTags row={row} period={period} /></>}>
                      <div className="reading-mobile-details">
                        <div className="reading-fields">{READING_FIELDS.map(({ field }) => renderInput(row, field, true))}</div>
                        <div className="reading-fields">
                          <div>Điện đã dùng <ConsumptionCell row={row} kind="electric" /></div>
                          <div>Nước đã dùng <ConsumptionCell row={row} kind="water" /></div>
                        </div>
                      </div>
                    </Card>
                  ))}
                </div>
                {walking ? (
                  <div className="reading-actions">
                    <Button icon={<ArrowLeftOutlined />} disabled={roomIndex === 0}
                      onClick={() => changeList('room', String(roomIndex - 1))}>Trước</Button>
                    <Typography.Text role="status">Phòng {roomIndex + 1} / {matchingRows.length}</Typography.Text>
                    <Button icon={<ArrowRightOutlined />} iconPlacement="end" disabled={roomIndex === matchingRows.length - 1}
                      onClick={() => changeList('room', String(roomIndex + 1))}>Tiếp</Button>
                  </div>
                ) : (
                  <Pagination simple align="center" current={page} pageSize={pageSize} total={matchingRows.length}
                    hideOnSinglePage onChange={(next) => changeList('page', String(next))} />
                )}
              </>
            ) : (
              // total > số dòng truyền vào nên antd coi pageRows là một trang đã cắt sẵn, không cắt lại.
              <Table className="reading-table" bordered rowKey={(row) => row.room.id} dataSource={pageRows} columns={columns} size="small"
                rowClassName={(row) => (row.locked ? 'reading-row--locked' : '')}
                loading={readingsQuery.isFetching} scroll={{ x: 820 }}
                pagination={{ current: page, pageSize, total: matchingRows.length, hideOnSinglePage: true, showSizeChanger: false,
                  onChange: (next) => changeList('page', String(next)) }} />
            )}
            {pageRows.length > 0 && (editableRows.length > 0 || readyForInvoice) && <div className="reading-actions">
              {editableRows.length > 0 && <>
                <Button type={readyForInvoice ? 'default' : 'primary'} loading={isSaving} disabled={!canSave}
                  aria-describedby="reading-save-hint"
                  onClick={() => saveReadings(editableRows.map(toReading))}>{filtered ? 'Lưu các phòng đã lọc' : 'Lưu tất cả'}</Button>
                <Typography.Text id="reading-save-hint" type="secondary" role="status">{saveHint}</Typography.Text>
                {incompleteCount > 0 && state !== 'needs' && (
                  <Button type="link" onClick={() => changeList('state', 'needs')}>Xem phòng cần sửa</Button>
                )}
              </>}
              {readyForInvoice && (
                <Link className="page-action-link page-action-link--primary" to={{ pathname: '/invoices', search: billingSearch({ buildingId, period }).toString() }}>
                  Sang Hóa đơn <ArrowRightOutlined aria-hidden />
                </Link>
              )}
            </div>}
          </>}
        </div>
      </Card>
    </section>
  );
}
