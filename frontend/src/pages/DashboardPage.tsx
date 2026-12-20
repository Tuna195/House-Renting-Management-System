import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Empty, Progress, Select, Skeleton, Tag } from 'antd';
import { Link, useSearchParams } from 'react-router-dom';
import { buildingsApi } from '../api/buildings';
import { getErrorMessage } from '../api/client';
import { dashboardApi } from '../api/dashboard';
import { RevenueChart } from './RevenueChart';
import { PageHeading } from '../components/PageHeading';
import { formatInvoiceDate, invoiceDaysOverdue } from '../features/invoices/invoiceDates';
import { billingSearch, readBillingSearch } from '../utils/billingSearch';
import { formatDate, formatPeriod, formatVND } from '../utils/format';
import { maintenanceStatusMap } from '../utils/status';

const todayLabel = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric',
});

export default function DashboardPage() {
  const [search, setSearch] = useSearchParams();
  const { buildingId } = readBillingSearch(search);
  const { data: buildings = [] } = useQuery({ queryKey: ['buildings'], queryFn: buildingsApi.list });
  const summary = useQuery({
    queryKey: ['dashboard', buildingId],
    queryFn: () => dashboardApi.summary(buildingId),
    staleTime: 60_000,
  });
  const data = summary.data;
  const heading = (
    <PageHeading
      title="Tổng quan"
      description={`${todayLabel.format(new Date())}${data ? ` · ${buildingId ? Number(buildings.some(({ id }) => id === buildingId)) : buildings.length} tòa nhà · ${data.rooms.total} phòng` : ''}`}
    >
      <Select
        aria-label="Tòa nhà"
        className="ledger-building-filter"
        placeholder="Tất cả tòa nhà"
        allowClear
        value={buildingId}
        options={buildings.map(({ id, name }) => ({ value: id, label: name }))}
        onChange={(id) => setSearch(billingSearch({ buildingId: id }), { replace: true })}
      />
    </PageHeading>
  );

  if (summary.isLoading || summary.isError || !data || !data.rooms.total) {
    return (
      <div className="page-stack">
        {heading}
        {summary.isLoading ? <Card><Skeleton active paragraph={{ rows: 6 }} /></Card> : summary.isError || !data ? (
          <Alert type="error" showIcon title={getErrorMessage(summary.error)}
            action={<Button size="small" onClick={() => void summary.refetch()}>Thử lại</Button>} />
        ) : (
          <Card title={<h2>Bắt đầu cho thuê</h2>}>
            <Empty description="Chưa có phòng nào. Hãy thêm tòa nhà rồi thêm phòng để bắt đầu quản lý.">
              <Link className="page-action-link page-action-link--primary" to="/buildings">Đi đến tòa nhà</Link>
            </Empty>
          </Card>
        )}
      </div>
    );
  }

  const { rooms, billing } = data;
  const oldest = data.overdueInvoices[0];
  const overdueShown = data.overdueInvoices.reduce((sum, invoice) => sum + invoice.remaining, 0);
  const steps = [
    { label: 'Ghi chỉ số', done: billing.readings, total: rooms.OCCUPIED, unit: 'phòng', path: '/meter-readings' },
    { label: 'Tạo hóa đơn', done: billing.generated, total: rooms.OCCUPIED, unit: 'hóa đơn', path: '/invoices' },
    { label: 'Phát hành', done: billing.issued, total: billing.generated, unit: 'hóa đơn', path: '/invoices' },
    { label: 'Thu tiền', done: billing.paid, total: billing.issued, unit: 'hóa đơn', path: '/invoices' },
  ];
  const unfinished = steps.find(({ done, total }) => done < total) ?? steps[steps.length - 1];
  const stepLink = (path: string) => ({ pathname: path, search: billingSearch({ buildingId, period: billing.period }).toString() });

  return (
    <div className="page-stack ledger-dashboard">
      {heading}
      <Card className="ledger-cycle">
        <div className="ledger-cycle-grid">
          <div>
            <h2>Thu tiền kỳ tháng {Number(billing.period.slice(5))}</h2>
            <span>Hạn ghi chỉ số: {formatInvoiceDate(billing.deadline)}</span>
          </div>
          <ol>
            {steps.map(({ label, done, total, unit, path }) => (
              <li key={label}>
                <Progress percent={total ? Math.min(100, 100 * done / total) : 0} showInfo={false} size="small" aria-label={label} />
                <Link to={stepLink(path)}>{label}</Link>
                <span>{done ? `${done}/${Math.max(done, total)} ${unit}` : 'Chưa bắt đầu'}</span>
              </li>
            ))}
          </ol>
          <Link className="page-action-link page-action-link--primary" to={stepLink(unfinished.path)}>
            {unfinished.label === 'Ghi chỉ số' ? 'Ghi tiếp chỉ số' : unfinished.label}
          </Link>
        </div>
      </Card>

      <div className="ledger-metrics" aria-label="Số liệu tổng quan">
        <Link to={stepLink('/invoices')}>
          <span>Đã thu trong tháng {Number(billing.period.slice(5))}</span>
          <strong>{formatVND(data.collectedThisMonth)}</strong>
          <small>Tổng thanh toán ghi nhận trong tháng</small>
        </Link>
        <Link to={oldest ? { pathname: '/invoices', search: `${billingSearch({ buildingId, period: oldest.period })}&status=OVERDUE` } : stepLink('/invoices')}>
          <span>Quá hạn chưa thu</span>
          <strong className={data.overdueBalance ? 'ledger-danger' : undefined}>{formatVND(data.overdueBalance)}</strong>
          <small>{data.overdueCount} hóa đơn{oldest && ` · lâu nhất ${invoiceDaysOverdue(oldest.dueDate)} ngày`}</small>
        </Link>
        <Link to={{ pathname: '/rooms', search: billingSearch({ buildingId }).toString() }}>
          <span>Trạng thái phòng</span>
          <strong>{rooms.OCCUPIED}/{rooms.total} phòng</strong>
          <small>{rooms.VACANT} trống · {rooms.MAINTENANCE} đang sửa</small>
          <div className="ledger-occupancy" role="img" aria-label={`${rooms.occupancyRate}% phòng đang thuê`}>
            <span style={{ width: `${100 * rooms.OCCUPIED / rooms.total}%` }} />
            <span style={{ width: `${100 * rooms.MAINTENANCE / rooms.total}%` }} />
          </div>
        </Link>
        <Link to={{ pathname: '/contracts', search: billingSearch({ buildingId }).toString() }}>
          <span>Hợp đồng sắp hết hạn</span>
          <strong>{data.expiringContractsCount}</strong>
          <small>trong 30 ngày tới</small>
        </Link>
      </div>

      <RevenueChart buildingId={buildingId} />
      <div className="ledger-dashboard-columns">
        <Card className="ledger-overdue" title={<h2>Hóa đơn quá hạn</h2>} extra={<Link to="/invoices">Xem tất cả hóa đơn</Link>}>
          {data.overdueInvoices.length ? (
            <div className="ledger-table-scroll">
              <table className="ledger-table">
                <thead><tr><th>Phòng</th><th>Người đại diện</th><th>Kỳ</th><th className="ledger-number">Còn nợ</th><th>Trễ hạn</th><th aria-label="Xử lý" /></tr></thead>
                <tbody>
                  {data.overdueInvoices.map((invoice) => (
                    <tr key={invoice.id}>
                      <td>{invoice.room.name} <small>· {invoice.room.building.name}</small></td>
                      <td>{invoice.primaryTenant?.fullName ?? '—'}</td>
                      <td>{invoice.period.slice(5)}/{invoice.period.slice(0, 4)}</td>
                      <td className="ledger-number">{formatVND(invoice.remaining)}</td>
                      <td className="ledger-danger">{invoiceDaysOverdue(invoice.dueDate)} ngày</td>
                      <td><Link to={`/invoices/${invoice.id}?payment=1`} aria-label={`Ghi thu ${invoice.room.name} · ${formatPeriod(invoice.period)}`}>Ghi thu</Link></td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr><th colSpan={3} scope="row">{data.overdueCount > data.overdueInvoices.length ? 'Tổng các dòng trên' : 'Tổng'}</th>
                    <td className="ledger-number">{formatVND(overdueShown)}</td><td colSpan={2} /></tr>
                </tfoot>
              </table>
            </div>
          ) : <Empty description="Không có hóa đơn quá hạn" />}
        </Card>

        <div className="page-stack">
          <Card className="ledger-activity" title={<h2>Sự cố chưa xử lý</h2>} extra={<Link to="/maintenance">Xem tất cả</Link>}>
            {data.recentMaintenance.length ? (
              <ul>
                {data.recentMaintenance.map((notice) => (
                  <li key={notice.id}>
                    <div><Link to="/maintenance">{notice.title}</Link>
                      <small>{notice.room.name} · {notice.room.building.name} · {formatDate(notice.createdAt)}</small></div>
                    <Tag color={maintenanceStatusMap[notice.status].color}>{maintenanceStatusMap[notice.status].label}</Tag>
                  </li>
                ))}
              </ul>
            ) : <Empty description="Không có sự cố nào đang chờ" />}
          </Card>
          <Card className="ledger-activity" title={<h2>Hợp đồng sắp hết hạn</h2>}>
            {data.expiringContracts.length ? (
              <ul>{data.expiringContracts.map((contract) => (
                <li key={contract.id}>
                  <div><strong>{contract.roomName}{contract.tenantName && ` · ${contract.tenantName}`}</strong>
                    <small>Hết hạn {formatInvoiceDate(contract.endDate)}</small></div>
                  <Link to={`/contracts/${contract.id}`}>Xem hợp đồng</Link>
                </li>
              ))}</ul>
            ) : <Empty description="Không có hợp đồng sắp hết hạn" />}
          </Card>
        </div>
      </div>
    </div>
  );
}
