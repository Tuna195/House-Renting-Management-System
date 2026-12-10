/** Trang nhập nhanh điện nước theo tòa nhà/tháng; điều phối truy vấn, bản nháp và lưu hàng loạt. */
import { ArrowRightOutlined, LeftOutlined, RightOutlined, SearchOutlined, SettingOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, DatePicker, Empty, Grid, Input, Select, Skeleton, Table, Tag, Typography } from 'antd';
import type { TableColumnsType } from 'antd';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Link, useSearchParams } from 'react-router-dom';
import { buildingsApi } from '../../api/buildings';
import { getErrorMessage } from '../../api/client';
import { meterApi } from '../../api/meter-readings';
import { PageHeading } from '../../components/PageHeading';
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

/** Kết nối dữ liệu API với bảng nhập, bộ lọc và phản hồi lưu cho chủ nhà. */
export default function MeterReadingsPage() {
  const { message } = App.useApp();
  const screens = Grid.useBreakpoint();
  const [search, setSearch] = useSearchParams();
  const { buildingId, period = dayjs().format('YYYY-MM') } = readBillingSearch(search);
  const { drafts, fieldErrors, error: saveError, isSaving, updateReading, saveReadings } = useScopedMeterReadings(buildingId, period, {
    onSaved: (saved) => message.success(`Đã lưu chỉ số tòa nhà #${saved.buildingId}, tháng ${saved.period}`),
    onError: (error) => message.error(getErrorMessage(error)),
  });

  const buildingsQuery = useQuery({ queryKey: ['buildings'], queryFn: buildingsApi.list });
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
    if (state === 'needs') return !row.locked && !saved;
    return true;
  });
  const lastPage = Math.max(1, Math.ceil(matchingRows.length / pageSize));
  const page = Math.min(lastPage, Math.max(1, Number.parseInt(search.get('page') ?? '', 10) || 1));
  const offset = (page - 1) * pageSize;
  const pageRows = matchingRows.slice(offset, offset + pageSize);
  const editableRows = matchingRows.filter((row) => !row.locked);
  const incompleteCount = editableRows.filter((row) => !isReadingValid(row)).length;
  const totalDrafts = Object.keys(drafts).length;
  const canSave =
    Boolean(buildingId) &&
    editableRows.length > 0 &&
    incompleteCount === 0 &&
    !readingsQuery.isFetching &&
    !readingsQuery.isError &&
    !isSaving;
  const readyForInvoice = rows.length > 0 && !isSaving && !readingsQuery.isFetching
    && rows.every((row) => row.locked || (row.current && !drafts[row.room.id] && isReadingValid(row)));
  const hasError = readingsQuery.isError || buildingsQuery.isError;
  const loading = buildingsQuery.isLoading || (buildingId !== undefined && readingsQuery.isPending);
  const saveHint = incompleteCount > 0
    ? `${incompleteCount} phòng còn thiếu hoặc có chỉ số chưa hợp lệ.`
    : editableRows.length === 0 ? 'Các phòng trong danh sách này đều đã khóa.'
      : `Lưu ${editableRows.length} phòng có thể sửa trên mọi trang của danh sách này.`;

  function changeList(key: 'floor' | 'q' | 'state' | 'page', value: string) {
    const next = new URLSearchParams(search);
    if (key !== 'page') next.delete('page');
    if (value) next.set(key, value);
    else next.delete(key);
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
    const groupClass = kind === 'electric' ? 'reading-group--electric' : 'reading-group--water';
    const dividerClass = kind === 'water' ? 'reading-group-start' : undefined;
    return {
      title,
      className: `${groupClass}${dividerClass ? ` ${dividerClass}` : ''}`,
      children: [
        { title: 'Đầu kỳ', width: 116, align: 'right', className: dividerClass, render: (_, row) => renderInput(row, `${kind}Start`) },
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
          <Typography.Text strong>{row.room.name}</Typography.Text>
          <Typography.Text type="secondary">{floorLabel(row.room.floor)}</Typography.Text>
          {row.locked && <Tag>Đã khóa</Tag>}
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
        <div className="field-row">
          <div>
            <label htmlFor="reading-building">Tòa nhà</label>
            <Select id="reading-building" aria-label="Tòa nhà" placeholder="Chọn tòa nhà" value={buildingId}
              loading={buildingsQuery.isLoading}
              options={buildingsQuery.data?.map(({ id, name }) => ({ value: id, label: name }))}
              onChange={(value) => setSearch(billingSearch({ buildingId: value, period }), { replace: true })} />
          </div>
          <div>
            <label htmlFor="reading-period">Tháng ghi chỉ số</label>
            <DatePicker id="reading-period" aria-label="Tháng ghi chỉ số" picker="month" format="MM/YYYY"
              allowClear={false} value={dayjs(`${period}-01`)} onChange={(date) => {
                if (date) setSearch(billingSearch({ buildingId, period: date.format('YYYY-MM') }), { replace: true });
              }} />
          </div>
        </div>
      </Card>
      {hasError && (
        <Alert
          type="error"
          title="Không tải được dữ liệu"
          action={<Button onClick={retryLoading}>Thử lại</Button>}
        />
      )}
      {!hasError && loading && <Card><Skeleton active title={false} /></Card>}
      {!hasError && !loading && rows.length === 0 && (
        <Card>
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={
            buildingId ? `Chưa có phòng có hợp đồng trong ${formatPeriod(period).toLowerCase()}.`
            : buildingsQuery.data?.length ? 'Chọn tòa nhà và tháng để xem các phòng cần ghi chỉ số.'
              : 'Thêm tòa nhà và phòng cho thuê để bắt đầu ghi chỉ số.'
          }>
            {buildingId ? <Link to="/contracts">Xem hợp đồng</Link>
              : !buildingsQuery.data?.length && <Link to="/buildings">Mở trang Tòa nhà</Link>}
          </Empty>
        </Card>
      )}
      {!hasError && rows.length > 0 && (
        <Card title={<h2>Chỉ số theo phòng</h2>}>
          <div className="reading-list">
            <div className="field-row reading-filters">
              <div className="reading-search">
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
            </div>
            <div className="reading-list-meta">
              <Typography.Text type="secondary" role="status">
                {matchingRows.length ? `${offset + 1}–${offset + pageRows.length} / ${matchingRows.length} phòng` : '0 phòng'}
                {filtered && ` · ${rows.length} phòng trong kỳ`}
              </Typography.Text>
              {lastPage > 1 && <div className="reading-pager" role="group" aria-label="Phân trang phòng">
                <Button aria-label="Trang trước" icon={<LeftOutlined />} disabled={page === 1}
                  onClick={() => changeList('page', String(page - 1))} />
                <span>Trang {page}/{lastPage}</span>
                <Button aria-label="Trang sau" icon={<RightOutlined />} disabled={page === lastPage}
                  onClick={() => changeList('page', String(page + 1))} />
              </div>}
            </div>
            {saveError && <Alert type="error" showIcon title={saveError} />}
            {pageRows.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không có phòng phù hợp.">
                <Button onClick={() => setSearch(billingSearch({ buildingId, period }), { replace: true })}>Xóa bộ lọc</Button>
              </Empty>
            ) : screens.lg === false ? (
              <div className="reading-room-grid" data-meter-grid>
                {pageRows.map((row) => (
                  <Card key={row.room.id} size="small" type="inner" title={row.room.name} extra={row.locked && <Tag>Đã khóa</Tag>}>
                    <div className="reading-mobile-details">
                      <Typography.Text type="secondary">{floorLabel(row.room.floor)}</Typography.Text>
                      <div className="reading-fields">{READING_FIELDS.map(({ field }) => renderInput(row, field, true))}</div>
                      <div className="reading-fields">
                        <div>Điện đã dùng <ConsumptionCell row={row} kind="electric" /></div>
                        <div>Nước đã dùng <ConsumptionCell row={row} kind="water" /></div>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            ) : (
              <Table className="reading-table" bordered rowKey={(row) => row.room.id} dataSource={pageRows} columns={columns} size="small"
                rowClassName={(row) => (row.locked ? 'reading-row--locked' : '')}
                loading={readingsQuery.isFetching} pagination={false} scroll={{ x: 820 }} />
            )}
            {pageRows.length > 0 && <div className="reading-actions">
              <Button type="primary" loading={isSaving} disabled={!canSave} aria-describedby={saveHint ? 'reading-save-hint' : undefined}
                onClick={() => saveReadings(editableRows.map(toReading))}>{filtered ? 'Lưu các phòng đã lọc' : 'Lưu tất cả'}</Button>
              <Typography.Text id="reading-save-hint" type="secondary" role="status">{saveHint}</Typography.Text>
              {readyForInvoice && (
                <Link className="page-action-link page-action-link--primary" to={{ pathname: '/invoices', search: billingSearch({ buildingId, period }).toString() }}>
                  Sang Hóa đơn <ArrowRightOutlined aria-hidden />
                </Link>
              )}
            </div>}
            {totalDrafts > 0 && (
              <Typography.Text type="secondary">{totalDrafts} phòng có chỉnh sửa chưa lưu. Bản nháp được giữ khi đổi bộ lọc trên trang này.</Typography.Text>
            )}
          </div>
        </Card>
      )}
    </section>
  );
}
