import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Drawer, Flex, InputNumber, Radio, Segmented, Table, Typography } from 'antd';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { Building, ElectricityTier, UtilityPricingInput, WaterBillingType } from '../../types';
import { formatVND, moneyFormatter, moneyParser } from '../../utils/format';
import {
  calculateElectricityBreakdown,
  calculateWaterCost,
  ELECTRICITY_PRESETS,
  MAX_DB_INT,
  MAX_ELECTRICITY_TIERS,
  validateElectricityTiers,
} from './utilityPricing.utils';

interface Props {
  building: Building | null;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (buildingId: number, values: UtilityPricingInput) => void;
}

type ElectricityMode = 'flat' | 'tiered';
interface TierDraft {
  key: number;
  upTo: number | null;
  price: number | null;
}
type BreakdownLine = ReturnType<typeof calculateElectricityBreakdown>['lines'][number];

const moneyInput = { min: 0, max: MAX_DB_INT, step: 100, formatter: moneyFormatter, parser: moneyParser };
const previewColumns = [
  { title: 'Khoảng tiêu thụ', dataIndex: 'rangeLabel' },
  { title: 'Số kWh', dataIndex: 'usage' },
  { title: 'Đơn giá', dataIndex: 'price', render: formatVND },
  { title: 'Thành tiền', dataIndex: 'amount', render: formatVND },
];

function isValidAmount(value: number | null): value is number {
  return value !== null && Number.isInteger(value) && value >= 0 && value <= MAX_DB_INT;
}

export function UtilityPricingDrawer({ building, submitting, onClose, onSubmit }: Props) {
  const inputId = useId();
  const tierSequence = useRef(0);
  const [mode, setMode] = useState<ElectricityMode>('flat');
  const [flatPrice, setFlatPrice] = useState<number | null>(null);
  const [tiers, setTiers] = useState<TierDraft[]>([]);
  const [waterBillingType, setWaterBillingType] = useState<WaterBillingType>('PER_M3');
  const [waterPrice, setWaterPrice] = useState<number | null>(null);
  const [kwh, setKwh] = useState<number | null>(130);
  const [waterQuantity, setWaterQuantity] = useState<number | null>(5);

  const loadTiers = useCallback((source: readonly ElectricityTier[]) => {
    setTiers(source.map(({ upTo, price }) => ({ key: ++tierSequence.current, upTo, price })));
  }, []);

  useEffect(() => {
    if (!building) return;
    const savedTiers = building.electricityTiers;
    const validTiers = savedTiers && validateElectricityTiers(savedTiers) === null ? savedTiers : undefined;
    setMode(validTiers && validTiers.length > 1 ? 'tiered' : 'flat');
    setFlatPrice(validTiers?.[0].price ?? building.electricityPrice);
    loadTiers(validTiers && validTiers.length > 1 ? validTiers : ELECTRICITY_PRESETS.simple3);
    setWaterBillingType(building.waterBillingType);
    setWaterPrice(building.waterPrice);
    setKwh(130);
    setWaterQuantity(5);
  }, [building, loadTiers]);

  const draft = mode === 'flat' ? [{ upTo: null, price: flatPrice }] : tiers;
  const electricityTiers = draft.map(({ upTo, price }) => ({ upTo, price: price ?? NaN }));
  const tierError = mode === 'tiered' && tiers.some(({ upTo }, index) => index < tiers.length - 1 && upTo === null)
    ? 'Vui lòng nhập mốc kWh cho các bậc giới hạn'
    : validateElectricityTiers(electricityTiers);
  const validWaterPrice = isValidAmount(waterPrice);
  const waterPriceError = waterPrice === null
    ? 'Vui lòng nhập giá nước'
    : validWaterPrice ? null : 'Giá nước phải là số nguyên trong giới hạn cho phép';
  const validationError = tierError ?? waterPriceError;
  const perPerson = waterBillingType === 'PER_PERSON';
  const waterPriceLabel = perPerson ? 'Giá nước (đ/người/tháng)' : 'Giá nước (đ/m³)';
  const waterQuantityLabel = perPerson ? 'Số người thử' : 'Nước tiêu thụ thử (m³)';
  const electricPreview = !tierError && isValidAmount(kwh) ? calculateElectricityBreakdown(kwh, electricityTiers) : null;
  const waterPreview = validWaterPrice && isValidAmount(waterQuantity)
    ? calculateWaterCost(waterBillingType, waterPrice, waterQuantity)
    : null;
  const previewTotal = electricPreview && waterPreview !== null ? electricPreview.total + waterPreview : null;
  const electricOverflow = electricPreview?.total === Number.MAX_SAFE_INTEGER;
  const waterOverflow = waterPreview !== null && !Number.isSafeInteger(waterPreview);
  const totalOverflow = previewTotal !== null && !Number.isSafeInteger(previewTotal);
  const lastBoundedUpTo = tiers.slice().reverse().find(({ upTo }) => isValidAmount(upTo) && upTo > 0)?.upTo ?? 0;
  const canAddTier = tiers.length < MAX_ELECTRICITY_TIERS && lastBoundedUpTo < MAX_DB_INT;

  function updateTier(key: number, changes: Partial<Pick<TierDraft, 'upTo' | 'price'>>) {
    setTiers((current) => current.map((tier) => tier.key === key ? { ...tier, ...changes } : tier));
  }

  function addTier() {
    if (!canAddTier) return;
    const upTo = Math.min(lastBoundedUpTo + 50, MAX_DB_INT);
    const last = tiers[tiers.length - 1];
    setTiers([...tiers.slice(0, -1), { key: ++tierSequence.current, upTo, price: last.price }, last]);
  }

  function save() {
    if (!building || submitting || validationError || !validWaterPrice) return;
    onSubmit(building.id, {
      electricityPrice: electricityTiers[0].price,
      electricityTiers,
      waterPrice,
      waterBillingType,
    });
  }

  return (
    <Drawer
      open={building !== null}
      size={640}
      aria-labelledby={`${inputId}-title`}
      title={<span id={`${inputId}-title`}>Tùy chỉnh giá điện nước — {building?.name ?? ''}</span>}
      onClose={submitting ? undefined : onClose}
      closable={!submitting}
      keyboard={!submitting}
      mask={{ closable: !submitting }}
      footer={(
        <Flex justify="end" gap="small">
          <Button onClick={onClose} disabled={submitting}>Hủy</Button>
          <Button type="primary" aria-label="Lưu bảng giá" loading={submitting}
            disabled={submitting || Boolean(validationError)} onClick={save}>
            Lưu bảng giá
          </Button>
        </Flex>
      )}
    >
      <div className="page-stack">
        <Typography.Text type="secondary">
          Bảng giá này áp dụng khi tạo hóa đơn mới cho các phòng trong tòa nhà. Hãy lưu khi bạn đổi mức giá hoặc cách tính.
        </Typography.Text>
        <Card size="small" title={<h2>Giá điện</h2>}>
          <Flex vertical gap="small">
            <Segmented<ElectricityMode>
              className="pricing-mode"
              block
              aria-label="Cách tính tiền điện"
              value={mode}
              options={[
                { label: 'Giá cố định (1 mức)', value: 'flat' },
                { label: 'Giá bậc thang lũy tiến', value: 'tiered' },
              ]}
              onChange={setMode}
            />
            <Typography.Text type="secondary">
              {mode === 'flat' ? 'Mỗi kWh dùng cùng một đơn giá.' : 'Phần điện tiêu thụ trong mỗi khoảng được tính theo giá của bậc đó.'}
            </Typography.Text>
            {mode === 'flat' ? (
              <div>
                <label className="required-label" htmlFor={`${inputId}-electricity-price`}>Giá điện (đ/kWh)</label>
                <InputNumber {...moneyInput} id={`${inputId}-electricity-price`}
                  value={flatPrice} onChange={(price) => setFlatPrice(price === '' ? null : price)} style={{ width: '100%' }} />
              </div>
            ) : (
              <>
                <Flex gap="small" wrap>
                  <Button onClick={() => loadTiers(ELECTRICITY_PRESETS.simple3)}>Mẫu 3 bậc</Button>
                  <Button onClick={() => loadTiers(ELECTRICITY_PRESETS.evn6)}>EVN 6 bậc</Button>
                </Flex>
                {tiers.map((tier, index) => {
                  const previous = tiers[index - 1]?.upTo ?? 0;
                  const last = index === tiers.length - 1;
                  const tierLabel = `Bậc ${index + 1}`;
                  return (
                    <Flex key={tier.key} gap="small" align="center" wrap>
                      <Typography.Text strong>{tierLabel}</Typography.Text>
                      <Flex align="center" gap="small" style={{ flex: '1 0 175px' }}>
                        {last ? (
                          <Typography.Text>
                            {index === 0 ? 'Mọi mức tiêu thụ' : `Trên ${previous} kWh`} (không giới hạn)
                          </Typography.Text>
                        ) : (
                          <>
                            <Typography.Text>Từ {index === 0 ? 0 : previous + 1} đến</Typography.Text>
                            <InputNumber aria-label={`Mốc kWh ${tierLabel}`} min={1} max={MAX_DB_INT} precision={0}
                              value={tier.upTo} onChange={(upTo) => updateTier(tier.key, { upTo })} />
                            <Typography.Text>kWh</Typography.Text>
                          </>
                        )}
                      </Flex>
                      <InputNumber {...moneyInput} aria-label={`Giá điện ${tierLabel} (đ/kWh)`} suffix="đ/kWh"
                        value={tier.price} onChange={(price) => updateTier(tier.key, { price: price === '' ? null : price })}
                        style={{ width: 140 }} />
                      {!last && (
                        <Button danger icon={<DeleteOutlined />} aria-label={`Xóa ${tierLabel}`}
                          onClick={() => setTiers((current) => current.filter(({ key }) => key !== tier.key))} />
                      )}
                    </Flex>
                  );
                })}
                <Button icon={<PlusOutlined />} disabled={!canAddTier} onClick={addTier} style={{ alignSelf: 'start' }}>
                  Thêm bậc
                </Button>
              </>
            )}
            {tierError && <Alert type="error" showIcon title={tierError} />}
          </Flex>
        </Card>

        <Card size="small" title={<h2>Giá nước</h2>}>
          <Flex vertical gap="small">
            <Radio.Group
              aria-label="Cách tính tiền nước"
              value={waterBillingType}
              onChange={(event) => setWaterBillingType(event.target.value)}
              options={[
                { label: 'Theo số khối (m³)', value: 'PER_M3' },
                { label: 'Theo đầu người', value: 'PER_PERSON' },
              ]}
            />
            <Typography.Text type="secondary">
              {perPerson ? 'Tính theo số người ở trong phòng.' : 'Tính theo số khối nước (m³) đã dùng trong tháng.'}
            </Typography.Text>
            {perPerson && <Alert type="warning" showIcon title="Lập hóa đơn tự động hiện yêu cầu tính nước theo m³." />}
            <div>
              <label className="required-label" htmlFor={`${inputId}-water-price`}>{waterPriceLabel}</label>
              <InputNumber {...moneyInput} id={`${inputId}-water-price`}
                value={waterPrice} onChange={(price) => setWaterPrice(price === '' ? null : price)} style={{ width: '100%' }} />
            </div>
            {waterPriceError && <Alert type="error" showIcon title={waterPriceError} />}
          </Flex>
        </Card>

        <Card className="pricing-preview" size="small" title={<h2>Tính thử tiền điện nước</h2>}>
          <Flex vertical gap="small">
            <Typography.Text type="secondary">Nhập mức sử dụng giả định để xem tiền dự kiến theo bảng giá đang chỉnh.</Typography.Text>
            <Flex gap="small" wrap>
              <div style={{ flex: '1 1 150px' }}>
                <label htmlFor={`${inputId}-electricity-usage`}>Điện tiêu thụ thử (kWh)</label>
                <InputNumber id={`${inputId}-electricity-usage`} min={0} max={MAX_DB_INT}
                  value={kwh} onChange={setKwh} style={{ width: '100%' }} />
              </div>
              <div style={{ flex: '1 1 150px' }}>
                <label htmlFor={`${inputId}-water-usage`}>{waterQuantityLabel}</label>
                <InputNumber id={`${inputId}-water-usage`} min={0} max={MAX_DB_INT}
                  value={waterQuantity} onChange={setWaterQuantity} style={{ width: '100%' }} />
              </div>
            </Flex>
            {(electricOverflow || waterOverflow || totalOverflow) && (
              <Alert type="warning" showIcon title="Số tiền tính thử đạt hoặc vượt giới hạn tính toán chính xác." />
            )}
            {electricPreview && !electricOverflow && (
              <>
                <Table<BreakdownLine> size="small" rowKey="index" columns={previewColumns} dataSource={electricPreview.lines}
                  pagination={false} scroll={{ x: 360 }} />
                <Flex justify="space-between"><Typography.Text>Tiền điện</Typography.Text>{formatVND(electricPreview.total)}</Flex>
              </>
            )}
            {waterPreview !== null && !waterOverflow && (
              <Flex justify="space-between"><Typography.Text>Tiền nước</Typography.Text>{formatVND(waterPreview)}</Flex>
            )}
            {previewTotal !== null && !electricOverflow && !waterOverflow && !totalOverflow && (
              <Flex justify="space-between" gap="small">
                <Typography.Text strong>Tổng tiền điện nước dự kiến</Typography.Text>
                <Typography.Text strong>{formatVND(previewTotal)}</Typography.Text>
          </Flex>
        )}
          </Flex>
        </Card>
      </div>
    </Drawer>
  );
}
