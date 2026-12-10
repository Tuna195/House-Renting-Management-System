import { useQuery } from '@tanstack/react-query';
import { Select, Spin } from 'antd';
import { useEffect, useState } from 'react';
import { roomsApi, type FloorFilter, type RoomOption } from '../api/rooms';
import type { RoomStatus } from '../types';

export function floorLabel(floor: number | null) {
  return floor === null ? 'Chưa gán tầng' : `Tầng ${floor}`;
}

/** Đọc tầng từ URL: "unset" hoặc số nguyên không âm; giá trị khác coi như "Tất cả tầng". */
export function parseFloor(value: string | null): FloorFilter | undefined {
  if (value === 'unset') return value;
  return value && /^(0|[1-9][0-9]{0,4})$/.test(value) ? Number(value) : undefined;
}

const ALL_FLOORS = 'all';

interface FloorSelectProps {
  id?: string;
  buildingId?: number;
  value?: FloorFilter;
  onChange: (floor: FloorFilter | undefined) => void;
}

/** Chọn tầng trong tòa nhà đã chọn: "Tất cả tầng", từng tầng, và "Chưa gán tầng" nếu tòa có phòng chưa gán. */
export function FloorSelect({ id, buildingId, value, onChange }: FloorSelectProps) {
  const floors = useQuery({
    queryKey: ['rooms', 'floors', buildingId],
    queryFn: ({ signal }) => roomsApi.floors(buildingId!, signal),
    enabled: buildingId !== undefined,
    staleTime: 60_000,
  });
  return (
    <Select id={id} aria-label={id ? undefined : 'Tầng'} disabled={buildingId === undefined} loading={floors.isFetching}
      placeholder="Chọn tòa nhà trước" value={buildingId === undefined ? undefined : String(value ?? ALL_FLOORS)}
      onChange={(next: string) => onChange(next === ALL_FLOORS ? undefined : next === 'unset' ? 'unset' : Number(next))}
      options={[
        { value: ALL_FLOORS, label: 'Tất cả tầng' },
        ...(floors.data ?? []).map((floor) => ({ value: floor === null ? 'unset' : String(floor), label: floorLabel(floor) })),
      ]} />
  );
}

interface RoomSelectProps {
  id?: string;
  buildingId?: number;
  floor?: FloorFilter;
  status?: RoomStatus;
  value?: number;
  placeholder?: string;
  onChange?: (roomId: number | undefined, room?: RoomOption) => void;
}

/**
 * Ô tìm phòng: chỉ gọi API khi đã có tòa nhà và người dùng mở ô (hoặc đã chọn phòng), debounce 250 ms, tối đa 20 gợi ý (giới hạn ở server).
 * Query key gồm đủ tòa/tầng/trạng thái/từ khóa nên kết quả của bộ lọc cũ không bao giờ hiện ở bộ lọc mới;
 * React Query hủy request cũ (qua signal) khi key đổi.
 */
export function RoomSelect({ id, buildingId, floor, status, value, placeholder = 'Tìm phòng', onChange }: RoomSelectProps) {
  const [opened, setOpened] = useState(false);
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(input.trim().slice(0, 100)), 250);
    return () => clearTimeout(timer);
  }, [input]);
  // Đổi tòa hoặc tầng thì bỏ từ khóa cũ.
  useEffect(() => { setInput(''); setQ(''); }, [buildingId, floor]);

  // Khi chưa gõ, gửi kèm phòng đang chọn để hiện đúng tên phòng sau khi tải lại trang.
  const params = { buildingId: buildingId!, floor, status, q: q || undefined, roomId: q ? undefined : value };
  const options = useQuery({
    queryKey: ['rooms', 'options', params],
    queryFn: ({ signal }) => roomsApi.options(params, signal),
    // Chưa mở ô và chưa chọn phòng thì không cần gợi ý: tải trang không tốn request này.
    enabled: buildingId !== undefined && (opened || value !== undefined),
    staleTime: 30_000,
  });
  const searching = options.isFetching || input.trim() !== q;
  return (
    <Select id={id} aria-label={id ? undefined : 'Phòng'} showSearch={{ filterOption: false, searchValue: input, onSearch: setInput }}
      allowClear disabled={buildingId === undefined} value={value} onOpenChange={(open) => open && setOpened(true)}
      placeholder={buildingId === undefined ? 'Chọn tòa nhà trước' : placeholder}
      notFoundContent={searching ? <Spin size="small" /> : 'Không tìm thấy phòng'}
      onChange={(next?: number) => onChange?.(next, options.data?.find((room) => room.id === next))}
      options={(options.data ?? []).map((room) => ({
        value: room.id,
        label: floor === undefined ? `${room.name} · ${floorLabel(room.floor)}` : room.name,
      }))} />
  );
}
