/** Ô nhập giữ nguyên dữ liệu sai, liên kết lỗi với input và hỗ trợ điều hướng cùng cột. */
import { Input, Typography } from 'antd';
import { getConsumption, getFieldError, READING_FIELDS, type EditableMeterRow, type MeterKind,
  type ReadingField, type ReadingValue } from './meterReadings.utils';

interface ReadingInputCellProps {
  row: EditableMeterRow;
  field: ReadingField;
  serverError?: string;
  showLabel?: boolean;
  onChange: (roomId: number, field: ReadingField, value: ReadingValue | null) => void;
}

/** Tìm dòng khả dụng tiếp theo/trước đó trong chính bảng hiện tại, không vượt sang bảng khác. */
function focusAdjacentInput(input: HTMLInputElement, field: ReadingField, backwards: boolean) {
  const grid = input.closest('[data-meter-grid], table');
  if (!grid) return;
  const inputs = Array.from(grid.querySelectorAll<HTMLInputElement>(`input[data-meter-field="${field}"]`));
  const index = inputs.indexOf(input);
  for (let next = index + (backwards ? -1 : 1); next >= 0 && next < inputs.length; next += backwards ? -1 : 1) {
    if (!inputs[next].disabled) {
      inputs[next].focus();
      return;
    }
  }
}

/** Hiển thị lỗi cụ thể; Tab dùng thứ tự DOM, Enter/Shift+Enter bỏ qua dòng đã khóa. */
export function ReadingInputCell({ row, field, serverError, showLabel, onChange }: ReadingInputCellProps) {
  const value = row.values[field];
  const localError = value === undefined ? undefined : getFieldError(row.values, field);
  const error = localError ?? serverError;
  const inputId = `meter-${row.room.id}-${field}`;
  const errorId = `${inputId}-error`;
  const label = READING_FIELDS.find((item) => item.field === field)?.label;
  // Kỳ đã khóa chỉ để xem: hiện số thường thay vì ô nhập bị disable.
  if (row.locked) {
    return (
      <div>
        {showLabel && <span className="reading-field-label">{label}</span>}
        <div className="reading-locked-value">{value ?? '—'}</div>
      </div>
    );
  }
  return (
    <div>
      {showLabel && <label htmlFor={inputId} className="reading-field-label">{label}</label>}
      <Input
        className="reading-input"
        aria-label={`${row.room.name} ${label}`}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        id={inputId}
        data-meter-field={field}
        inputMode="numeric"
        autoComplete="off"
        value={value ?? ''}
        status={error ? 'error' : undefined}
        onChange={(event) => onChange(row.room.id, field, event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            focusAdjacentInput(event.currentTarget, field, event.shiftKey);
          }
        }}
      />
      {error && <small id={errorId} className="reading-field-error">{error}</small>}
    </div>
  );
}

/** Hiển thị tiêu thụ và cảnh báo bằng chữ; dữ liệu chưa hợp lệ không tạo tiêu thụ giả. */
export function ConsumptionCell({ row, kind }: { row: EditableMeterRow; kind: MeterKind }) {
  const consumption = getConsumption(row, kind);
  if (!consumption) return <div className="reading-consumption"><Typography.Text type="secondary">—</Typography.Text></div>;
  return (
    <div className="reading-consumption">
      <Typography.Text strong>{consumption.usage} {kind === 'electric' ? 'kWh' : 'm³'}</Typography.Text>
      {consumption.warning && <div><Typography.Text type="warning">{consumption.warning}</Typography.Text></div>}
    </div>
  );
}
