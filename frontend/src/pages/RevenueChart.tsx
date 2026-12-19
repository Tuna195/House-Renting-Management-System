import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Skeleton } from 'antd';
import { dashboardApi } from '../api/dashboard';
import { formatPeriod, formatVND } from '../utils/format';

const compact = new Intl.NumberFormat('vi-VN', { notation: 'compact', maximumFractionDigits: 1 });

export function RevenueChart({ buildingId }: { buildingId?: number }) {
  const revenue = useQuery({ queryKey: ['revenue', buildingId], queryFn: () => dashboardApi.revenue(buildingId) });
  const max = Math.max(1, ...(revenue.data ?? []).map(({ amount }) => amount));

  return (
    <Card title="Doanh thu 6 tháng" className="revenue-card">
      {revenue.isPending && <Skeleton active title={false} paragraph={{ rows: 4 }} />}
      {revenue.isError && <Alert type="error" title="Không tải được doanh thu"
        action={<Button onClick={() => void revenue.refetch()}>Thử lại</Button>} />}
      {revenue.data && <>
        <p>Tiền thực thu theo tháng thanh toán</p>
        <ul className="revenue-chart" aria-label="Doanh thu từng tháng">
          {revenue.data.map(({ period, amount }) => (
            <li key={period} title={`${formatPeriod(period)} · ${formatVND(amount)}`} aria-label={`${formatPeriod(period)}, ${formatVND(amount)}`}>
              <span aria-hidden="true">{compact.format(amount)} ₫</span>
              <div className="revenue-chart-track" aria-hidden="true">
                <span style={{ height: `${100 * amount / max}%` }} />
              </div>
              <span aria-hidden="true">{period.slice(5)}/{period.slice(2, 4)}</span>
            </li>
          ))}
        </ul>
      </>}
    </Card>
  );
}
