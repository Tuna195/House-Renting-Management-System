import { useQuery } from '@tanstack/react-query';
import { Alert, Card, Empty, Skeleton, Tag } from 'antd';
import { Link } from 'react-router-dom';
import { getErrorMessage } from '../api/client';
import { portalApi } from '../api/portal';
import { InvoiceStatusTag } from '../components/InvoiceStatusTag';
import { PageHeading } from '../components/PageHeading';
import { useAuth } from '../features/auth/AuthContext';
import { formatInvoiceDate, invoiceDaysOverdue } from '../features/invoices/invoiceDates';
import { CachedInvoiceAlert, usePortalInvoiceDetail, usePortalInvoiceList } from '../features/portal/offlineInvoices';
import type { InvoiceItemRow } from '../types';
import { formatVND } from '../utils/format';

function InvoiceItemLabel({ item }: { item: InvoiceItemRow }) {
  if (item.type === 'RENT') return <>Tiền phòng</>;
  if (item.type === 'ELECTRICITY' || item.type === 'WATER') {
    return <>{item.type === 'ELECTRICITY' ? 'Điện' : 'Nước'} <span>· {item.quantity} {item.type === 'ELECTRICITY' ? 'kWh' : 'm³'}</span></>;
  }
  return <>{item.description}</>;
}

export default function TenantHomePage() {
  const { user } = useAuth();
  const me = useQuery({ queryKey: ['portal', 'me'], queryFn: portalApi.getMe });
  const invoices = usePortalInvoiceList();
  const maintenance = useQuery({ queryKey: ['portal', 'maintenance'], queryFn: portalApi.listMaintenance });
  const contract = me.data?.contract;
  const location = contract
    ? `Phòng ${contract.room.name} · ${contract.room.building.name} · ${contract.room.building.address}`
    : undefined;
  const name = me.data?.user.fullName ?? user?.fullName;
  const invoice = invoices.data?.value[0];
  const invoiceId = invoice?.id;
  const detail = usePortalInvoiceDetail(invoiceId);
  const currentInvoice = detail.data?.value ?? invoice;
  const payable = currentInvoice?.status === 'UNPAID' || currentInvoice?.status === 'PARTIAL';
  const lateDays = payable && currentInvoice ? invoiceDaysOverdue(currentInvoice.dueDate) : 0;
  const openIssues = maintenance.data?.filter(({ status }) => status === 'OPEN' || status === 'IN_PROGRESS').length;

  return (
    <div className="page-stack portal-home">
      <PageHeading title={name ? `Chào ${name}` : 'Trang chủ'} description={location} />
      <CachedInvoiceAlert savedAt={detail.data?.savedAt ?? invoices.data?.savedAt} />

      <Card className="portal-ledger-card">
        {invoices.isPending ? <Skeleton active paragraph={{ rows: 3 }} /> : invoices.isError ? (
          <Alert type="error" title={getErrorMessage(invoices.error)} />
        ) : currentInvoice ? (
          <div className="portal-ledger">
            <div className="portal-ledger-heading">
              <h2>Hóa đơn kỳ {currentInvoice.period.slice(5)}/{currentInvoice.period.slice(0, 4)}</h2>
              {lateDays > 0 ? <Tag color="red">Quá hạn {lateDays} ngày</Tag> : <InvoiceStatusTag status={currentInvoice.status} />}
            </div>
            <strong className="portal-ledger-amount">
              {formatVND(payable ? Math.max(0, currentInvoice.totalAmount - currentInvoice.paidAmount) : currentInvoice.totalAmount)}
            </strong>
            <span className={lateDays > 0 ? 'ledger-danger' : undefined}>Hạn đóng {formatInvoiceDate(currentInvoice.dueDate)}</span>
            {detail.isPending && <Skeleton active title={false} paragraph={{ rows: 3 }} />}
            {!!detail.data?.value.items.length && (
              <dl className="portal-ledger-items">
                {detail.data.value.items.map((item) => (
                  <div key={item.id}><dt><InvoiceItemLabel item={item} /></dt><dd>{formatVND(item.amount)}</dd></div>
                ))}
              </dl>
            )}
            {payable && <p>Nếu chưa thấy khoản tiền đã chuyển, mở chi tiết hóa đơn để báo chủ nhà.</p>}
            <Link className="page-action-link page-action-link--primary portal-home-shortcut"
              to={`/portal/invoices/${currentInvoice.id}`}>Xem chi tiết hóa đơn</Link>
          </div>
        ) : <Empty description="Chưa có hóa đơn nào được phát hành" />}
      </Card>

      <Card className="portal-ledger-card">
        <div className="portal-contract">
          <div>
            <h2>Hợp đồng</h2>
            {me.isPending ? <Skeleton active title={false} paragraph={{ rows: 1 }} /> : me.isError ? (
              <Alert type="error" title={getErrorMessage(me.error)} />
            ) : contract ? (
              <p>{contract.endDate ? `Đến ${formatInvoiceDate(contract.endDate)}` : 'Không thời hạn'} · Tiền cọc {formatVND(contract.deposit)}</p>
            ) : <p>Chưa có hợp đồng đang hiệu lực.</p>}
          </div>
          {contract && <Link to="/portal/contract" aria-label="Xem hợp đồng">Xem</Link>}
        </div>
      </Card>

      <Card className="portal-ledger-card">
        <h2>Sự cố</h2>
        {maintenance.isError ? <Alert type="error" title={getErrorMessage(maintenance.error)} /> : (
          <p>{maintenance.isPending ? 'Đang tải sự cố…' : openIssues ? `${openIssues} sự cố đang mở.` : 'Không có sự cố nào đang mở.'}</p>
        )}
        <Link className="page-action-link portal-home-shortcut" to="/portal/maintenance">Báo sự cố</Link>
      </Card>
    </div>
  );
}
