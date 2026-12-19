import { Link } from 'react-router-dom';
import type { Room } from '../../types';
import { formatVND } from '../../utils/format';
import { ROOM_STATUS } from '../../utils/status';
import { compareText } from '../../utils/table';
import { formatInvoiceDate, invoiceDaysOverdue } from '../invoices/invoiceDates';

export function RoomMapLegend({ rooms }: { rooms: Room[] }) {
  const stats = { OCCUPIED: 0, VACANT: 0, MAINTENANCE: 0, overdue: 0 };
  for (const room of rooms) {
    stats[room.status]++;
    if (room.hasOverdueInvoice) stats.overdue++;
  }
  return (
    <ul className="ledger-room-legend" aria-label="Tình trạng các phòng">
      <li><span className="ledger-dot ledger-dot-occupied" />{stats.OCCUPIED} đang thuê</li>
      <li><span className="ledger-dot ledger-dot-vacant" />{stats.VACANT} trống</li>
      <li><span className="ledger-dot ledger-dot-maintenance" />{stats.MAINTENANCE} đang sửa</li>
      <li className="ledger-danger"><span className="ledger-dot ledger-dot-overdue" />{stats.overdue} quá hạn</li>
    </ul>
  );
}

function roomNote(room: Room) {
  if (room.overdue) {
    return `Quá hạn ${invoiceDaysOverdue(room.overdue.since)} ngày · nợ ${formatVND(room.overdue.balance)}`;
  }
  if (room.hasOverdueInvoice) return 'Có hóa đơn quá hạn';
  if (room.openMaintenanceCount) return `${room.openMaintenanceCount} sự cố chờ tiếp nhận`;
  if (room.contractEndDate) {
    const remaining = new Date(room.contractEndDate).getTime() - Date.now();
    if (remaining >= 0 && remaining <= 30 * 86_400_000) return `Hợp đồng hết hạn ${formatInvoiceDate(room.contractEndDate)}`;
  }
  return null;
}

export function RoomMap({ rooms, roomListSearch }: { rooms: Room[]; roomListSearch: string }) {
  const floors = new Map<number | null, Room[]>();
  for (const room of rooms) {
    const group = floors.get(room.floor) ?? [];
    group.push(room);
    floors.set(room.floor, group);
  }

  return (
    <div className="page-stack ledger-room-map">
      {[...floors.entries()].sort(([a], [b]) => (b ?? -Infinity) - (a ?? -Infinity)).map(([floor, entries]) => (
        <section key={floor ?? 'unset'}>
          <h2>{floor == null ? 'Chưa ghi tầng' : floor === 0 ? 'Tầng trệt' : `Tầng ${floor}`} · {entries.length} phòng</h2>
          <div className="ledger-room-grid">
            {entries.sort((a, b) => compareText(a.name, b.name)).map((room) => {
              const status = ROOM_STATUS[room.status].label;
              const note = roomNote(room);
              return (
                <Link key={room.id} to={`/rooms/${room.id}`} state={{ roomListSearch }}
                  aria-label={`Phòng ${room.name}, ${status}${room.hasOverdueInvoice ? ', có hóa đơn quá hạn' : ''}`}
                  className={`ledger-room ledger-room-${room.status.toLowerCase()}${room.hasOverdueInvoice ? ' ledger-room-overdue' : ''}`}>
                  <div className="ledger-room-heading">
                    <strong>{room.name}</strong>
                    <span className={`ledger-room-status ledger-room-status-${room.status.toLowerCase()}`}>{status}</span>
                  </div>
                  {room.primaryTenant && <span>{room.primaryTenant.fullName}</span>}
                  {note && <span className={room.hasOverdueInvoice ? 'ledger-danger' : 'ledger-warning'}>{note}</span>}
                  <div className="ledger-room-meta">
                    <span>{formatVND(room.baseRent)}</span>
                    {room.area != null && <span>{room.area} m²</span>}
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
