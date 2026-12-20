// Kiểu dữ liệu trả về từ API. Giữ KHỚP với backend/prisma/schema.prisma.
// Backend thêm/đổi trường nào thì cập nhật ở đây, TypeScript sẽ chỉ ra mọi chỗ cần sửa.

export type Role = 'LANDLORD' | 'TENANT';

export interface User {
  id: number;
  email: string;
  fullName: string;
  phone: string | null;
  role: Role;
  createdAt: string;
}

export interface AuthResponse {
  user: User;
  token: string;
}

export type WaterBillingType = 'PER_M3' | 'PER_PERSON';

export interface ElectricityTier {
  id?: number;
  upTo: number | null;
  price: number;
}

export interface UtilityPricingInput {
  electricityPrice: number;
  electricityTiers: { upTo: number | null; price: number }[];
  waterPrice: number;
  waterBillingType: WaterBillingType;
}

export interface Building {
  id: number;
  name: string;
  address: string;
  description: string | null;
  electricityPrice: number;
  electricityTiers?: ElectricityTier[];
  waterPrice: number;
  waterBillingType: WaterBillingType;
  invoiceDueDay: number;
  bankBin?: string | null;
  bankAccountNo?: string | null;
  bankAccountName?: string | null;
  createdAt: string;
  _count?: { rooms: number };
}

// Dữ liệu gửi lên khi tạo/sửa (không có id, createdAt...)
export type BuildingInput = Pick<
  Building,
  'name' | 'address' | 'electricityPrice' | 'waterPrice' | 'waterBillingType' | 'invoiceDueDay'
> & {
  description?: string;
  bankBin?: string | null;
  bankAccountNo?: string | null;
  bankAccountName?: string | null;
  oldAccountStillValid?: boolean;
};

// TODO: thêm Room, Tenant, Contract, MeterReading, Invoice... khi làm các module tương ứng

export type Tenant = {
  id: number;
  ownerId: number;
  userId: number | null;
  fullName: string;
  phone: string;
  email: string | null;
  idNumberMasked: string | null; // API chỉ trả 4 số cuối dạng ********4321; xem đủ qua revealIdNumber
  anonymizedAt: string | null;
  dateOfBirth: string | null; // Trả về từ API thường là string ISO
  hometown: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  currentRoom?: { id: number; name: string } | null; // phòng đang ở (GET /tenants)
};

// Dữ liệu gửi lên khi tạo/sửa (không có id, ownerId, userId, createdAt...)
export type TenantInput = Pick<Tenant, 'fullName' | 'phone'> & {
  email?: string | null;
  idNumber?: string | null;
  dateOfBirth?: string | null;
  hometown?: string | null;
  note?: string | null;
};
export type ConsentPurpose = 'WEB_PUSH_REMINDER' | 'EMAIL_REMINDER';
export type UserConsent = { purpose: ConsentPurpose; granted: boolean; policyVersion: string | null; createdAt: string | null };

export type RoomStatus = 'VACANT' | 'OCCUPIED' | 'MAINTENANCE';

export interface Room {
  id: number;
  buildingId: number;
  name: string;
  floor: number | null;
  area: number | null;
  baseRent: number;
  maxOccupants: number;
  status: RoomStatus;
  createdAt: string;
  building?: Pick<Building, 'id' | 'name'>;
  // Chỉ có ở GET /rooms (danh sách): người đại diện HĐ đang hiệu lực, có hóa đơn quá hạn không
  primaryTenant?: Pick<Tenant, 'id' | 'fullName' | 'phone'> | null;
  hasOverdueInvoice?: boolean;
  overdue?: { since: string; balance: number } | null;
  contractEndDate?: string | null;
  openMaintenanceCount?: number;
}

export type RoomInput = Pick<Room, 'buildingId' | 'name' | 'baseRent' | 'maxOccupants'> & {
  floor?: number | null;
  area?: number | null;
};

// Khi sửa: không đổi được tòa nhà; trạng thái chỉ đổi tay giữa Trống ↔ Sửa chữa
export type RoomUpdateInput = Partial<Omit<RoomInput, 'buildingId'>> & { status?: Exclude<RoomStatus, 'OCCUPIED'> };

export type ServiceUnit = 'PER_ROOM' | 'PER_PERSON' | 'PER_QUANTITY';

export interface Service {
  id: number;
  buildingId: number;
  name: string;
  price: number;
  unit: ServiceUnit;
  isActive: boolean;
  createdAt: string;
  _count?: { contractServices: number }; // số hợp đồng đang dùng dịch vụ này
}

export type ServiceInput = Pick<Service, 'buildingId' | 'name' | 'price' | 'unit'> & { isActive?: boolean };

// Khi sửa: không đổi được tòa nhà
export type ServiceUpdateInput = Partial<Omit<ServiceInput, 'buildingId'>>;

/** Kết quả DELETE /services/:id khi dịch vụ đã dùng → chỉ ẩn, không xóa */
export interface ServiceArchivedResult {
  archived: true;
  service: Service;
}

export type ContractStatus = 'ACTIVE' | 'ENDED' | 'CANCELLED';

export interface ContractTenant {
  tenantId: number;
  isPrimary: boolean;
  tenant?: Pick<Tenant, 'id' | 'fullName' | 'phone'>;
}

export interface ContractService {
  serviceId: number;
  quantity: number;
  service?: Service;
}

export interface Contract {
  id: number;
  roomId: number;
  startDate: string;
  endDate: string | null;
  rentPrice: number;
  deposit: number;
  status: ContractStatus;
  /** Chỉ số bàn giao: dùng tách điện nước khi vào/trả phòng giữa tháng. */
  moveInElectric?: number | null;
  moveInWater?: number | null;
  moveOutElectric?: number | null;
  moveOutWater?: number | null;
  room?: Pick<Room, 'id' | 'name'> & {
    buildingId?: number;
    maxOccupants?: number;
    building?: Pick<Building, 'id' | 'name'>;
  };
  tenants?: ContractTenant[];
  services?: ContractService[];
}

/** Một dòng của GET /contracts (đã phân trang ở server). */
export interface ContractListRow {
  id: number;
  roomId: number;
  status: ContractStatus;
  startDate: string;
  endDate: string | null;
  rentPrice: number;
  roomName: string;
  floor: number | null;
  buildingId: number;
  buildingName: string;
  tenantName: string | null;
  tenantPhone: string | null;
}

export interface ContractListResult {
  rows: ContractListRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ContractDetail extends Contract {
  room: NonNullable<Contract['room']> & Pick<Room, 'buildingId' | 'maxOccupants'>;
}

/** Dữ liệu gửi lên khi tạo hợp đồng (POST /contracts) */
export interface ContractInput {
  roomId: number;
  startDate: string;
  endDate?: string;
  rentPrice: number;
  deposit: number;
  tenantIds: number[];
  primaryTenantId: number;
  services: { serviceId: number; quantity: number }[];
  moveInElectric?: number | null;
  moveInWater?: number | null;
}

/** Sửa hợp đồng: bắt buộc lý do, được ghi vào nhật ký mà khách thuê cũng xem được. */
export type ContractUpdateInput = Partial<Omit<ContractInput, 'roomId' | 'endDate'>> & { endDate?: string | null; reason: string };

/** Kết thúc hợp đồng (trả phòng), có thể giữa tháng. */
export interface ContractEndInput {
  endDate: string;
  reason?: string;
  moveOutElectric?: number | null;
  moveOutWater?: number | null;
}

export type ContractAuditAction = 'CREATED' | 'UPDATED' | 'ENDED' | 'DELETED';

export interface ContractChange {
  field: string;
  label: string;
  from: string | number | null;
  to: string | number | null;
}

/** Một dòng nhật ký hợp đồng (GET /contracts/:id/history, GET /portal/contract/history). */
export interface ContractHistoryEntry {
  id: number;
  action: ContractAuditAction;
  actorName: string;
  reason: string | null;
  changes: ContractChange[];
  createdAt: string;
}

export interface MeterReading {
  id: number;
  roomId: number;
  period: string; // "YYYY-MM"
  electricStart: number;
  electricEnd: number;
  waterStart: number;
  waterEnd: number;
  recordedAt: string;
  note: string | null;
}

/** GET /rooms/:id — phòng kèm hợp đồng đang hiệu lực và 6 kỳ chỉ số gần nhất */
export interface RoomDetail extends Omit<Room, 'building'> {
  building: Pick<Building, 'id' | 'name' | 'address'>;
  currentContract: Contract | null;
  meterReadings: MeterReading[];
  _count: { contracts: number };
}

// -----------------------------------------------------------------------------
// TV4 — SỰ CỐ & CỔNG KHÁCH THUÊ
// -----------------------------------------------------------------------------

export type MaintenanceStatus = 'OPEN' | 'IN_PROGRESS' | 'DONE' | 'REJECTED';

export type InvoiceStatus = 'DRAFT' | 'UNPAID' | 'PARTIAL' | 'PAID' | 'CANCELLED';

export interface InvoiceItemRow {
  id: number;
  type: 'RENT' | 'ELECTRICITY' | 'WATER' | 'SERVICE' | 'OTHER' | 'DISCOUNT';
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

export interface InvoiceSummary {
  id: number;
  contractId: number;
  period: string;
  /** Phiên bản trong kỳ: tăng khi hủy rồi tạo lại hóa đơn. */
  revision: number;
  status: InvoiceStatus;
  totalAmount: number;
  paidAmount: number;
  dueDate: string;
  building: { id: number; name: string };
  room: { id: number; name: string };
  primaryTenant: { id: number; fullName: string } | null;
}

/** Kết quả kiểm chứng niêm phong do server tính mỗi lần mở hóa đơn. */
export interface InvoiceIntegrity {
  status: 'VALID' | 'TAMPERED' | 'NOT_SEALED';
  mismatches: string[];
}

export type QrUnavailableReason =
  | 'INTEGRITY_TAMPERED'
  | 'INVOICE_NOT_PAYABLE'
  | 'NO_REMAINING_AMOUNT'
  | 'NO_BANK_ACCOUNT'
  | 'DEMO_ACCOUNT_NOT_ALLOWED';

export interface InvoiceQrData {
  payload: string;
  bankBin: string;
  bankName: string;
  accountNo: string;
  accountName: string;
  amount: number;
  asOf: string;
  demo: boolean;
}

export interface InvoiceTransferReport {
  id: number;
  amount: number;
  transferredAt: string;
  note: string | null;
  createdAt: string;
}

export interface ReportTransferInput {
  amount: number;
  transferredAt: string;
  note?: string;
}

export interface InvoiceDetail extends Omit<InvoiceSummary, 'building'> {
  building: { id: number; name: string; address?: string };
  integrity?: InvoiceIntegrity;
  qr?: InvoiceQrData | null;
  qrUnavailableReason?: QrUnavailableReason | null;
  transferReports?: InvoiceTransferReport[];
  issuedAt: string | null;
  paymentCode: string;
  note: string | null;
  items: InvoiceItemRow[];
  payments: {
    id: number;
    amount: number;
    method: 'CASH' | 'BANK_TRANSFER' | 'VIETQR';
    paidAt: string;
    note: string | null;
  }[];
}

export interface InvoiceListRow {
  id: number;
  paymentCode: string;
  createdAt: string;
  status: InvoiceStatus;
  totalAmount: number;
  paidAmount: number;
  dueDate: string;
  settledAt: string | null;
  roomName: string;
  buildingName?: string;
  tenantName: string | null;
}

export interface InvoiceListResult {
  rows: InvoiceListRow[];
  total: number;
  page: number;
  pageSize: number;
  filteredTotals?: { invoiced: number; collected: number; remaining: number };
  summary: {
    draft: number; due: number; paid: number; cancelled: number;
    overdue?: number; partial?: number;
    invoiced: number; collected: number; remaining: number;
  };
}

export type InvoiceItemInput = Omit<InvoiceItemRow, 'id'>;

export interface UpdateDraftInvoiceInput {
  items: InvoiceItemInput[];
  dueDate?: string;
  note?: string | null;
}

export interface RecordPaymentInput {
  amount: number;
  method: 'CASH' | 'BANK_TRANSFER' | 'VIETQR';
  paidAt?: string;
  note?: string;
}

export interface InvoiceIssueProgress {
  total: number;
  issued: number;
  done: boolean;
}

export type InvoiceGenerationInput =
  | { scope: 'ROOM'; roomId: number; period: string }
  | { scope: 'ROOMS'; roomIds: number[]; period: string }
  | { scope: 'BUILDING'; buildingId: number; period: string }
  | { scope: 'ALL_BUILDINGS'; period: string };

export type InvoiceIssueCode =
  | 'INVALID_ELECTRICITY_TIERS' | 'WATER_NOT_PER_M3' | 'INVALID_DUE_DAY'
  | 'NO_CONTRACT' | 'MULTIPLE_CONTRACTS' | 'PARTIAL_PERIOD'
  | 'MISSING_READING' | 'ALREADY_EXISTS' | 'INVALID_SERVICE' | 'CALCULATION_ERROR';

interface NamedRef {
  id: number;
  name: string;
}

/** Phòng (hoặc cả tòa nhà khi room = null) chưa đủ điều kiện tạo hóa đơn. */
export interface InvoiceIssue {
  code: InvoiceIssueCode;
  message: string;
  building: NamedRef;
  room: NamedRef | null;
  contractId: number | null;
}

export interface InvoicePreflightResult {
  period: string;
  eligible: { building: NamedRef; room: NamedRef; contractId: number; totalAmount: number }[];
  issues: InvoiceIssue[];
}

export type InvoiceIssueCounts = Partial<Record<InvoiceIssueCode, number>>;
export interface InvoicePreviewSummary {
  readyCount: number;
  totalAmount: number;
  issueCounts: InvoiceIssueCounts;
}

export interface MaintenanceRequest {
  id: number;
  roomId: number;
  createdById: number;
  title: string;
  description: string | null;
  imageUrl: string | null;
  status: MaintenanceStatus;
  createdAt: string;
  resolvedAt: string | null;
  room?: {
    id: number;
    name: string;
    building?: { id: number; name: string; address?: string };
  };
  createdBy?: {
    id: number;
    fullName: string;
    phone?: string;
    email?: string;
  };
}

export interface CreateMaintenanceInput {
  title: string;
  description?: string;
  imageUrl?: string;
}

export type NotificationCategory =
  | 'GENERAL' | 'INVOICE_DRAFT_DIGEST' | 'INVOICE_ISSUED' | 'INVOICE_DUE_REMINDER' | 'INVOICE_OVERDUE_REMINDER'
  | 'INVOICE_OVERDUE_DIGEST' | 'PAYMENT_RECEIVED' | 'MAINTENANCE';
export type NotificationGroup = 'INVOICE' | 'OVERDUE' | 'MAINTENANCE';

export interface NotificationItem {
  id: number;
  title: string;
  body: string;
  link: string | null;
  category: NotificationCategory;
  metadata: { buildingName?: string; roomName?: string; period?: string; buildingId?: number } | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationListParams {
  group?: NotificationGroup;
  unread?: boolean;
  page?: number;
  pageSize?: 10 | 20 | 50;
}

export interface NotificationListResponse {
  items: NotificationItem[];
  unreadCount: number;
  total: number;
  page: number;
  pageSize: number;
}

export interface ActiveContract {
  id: number;
  roomId: number;
  startDate: string;
  endDate: string | null;
  rentPrice: number;
  status: 'ACTIVE' | 'ENDED' | 'CANCELLED';
  room: {
    id: number;
    name: string;
    floor?: number | null;
    area?: number | null;
    building: {
      id: number;
      name: string;
      address: string;
    };
  };
}

export interface PortalContractTenant {
  tenantId: number;
  isPrimary: boolean;
  tenant: {
    id: number;
    fullName: string;
    phone: string;
    email: string | null;
  };
}

export interface PortalContractService {
  serviceId: number;
  quantity: number;
  service: {
    id: number;
    name: string;
    price: number;
    unit: ServiceUnit;
    isActive: boolean;
  };
}

export interface PortalContractDetail {
  id: number;
  roomId: number;
  startDate: string;
  endDate: string | null;
  rentPrice: number;
  deposit: number;
  status: ContractStatus;
  room: {
    id: number;
    name: string;
    floor: number | null;
    area: number | null;
    maxOccupants: number;
    building: {
      id: number;
      name: string;
      address: string;
    };
  };
  tenants: PortalContractTenant[];
  services: PortalContractService[];
}

export interface PortalMeResponse {
  user: {
    id: number;
    fullName: string;
    email: string;
    phone: string | null;
  };
  contract: PortalContractDetail | null;
}

export interface PortalInvoiceSummary {
  id: number;
  contractId: number;
  period: string;
  /** Phiên bản trong kỳ: tăng khi hủy rồi tạo lại hóa đơn. */
  revision: number;
  status: InvoiceStatus;
  totalAmount: number;
  paidAmount: number;
  dueDate: string;
  issuedAt: string | null;
  paymentCode: string;
  building: { id: number; name: string; address: string };
  room: { id: number; name: string };
}

export interface PortalInvoiceDetail extends PortalInvoiceSummary {
  primaryTenant?: { id: number; fullName: string } | null;
  integrity?: InvoiceIntegrity;
  qr?: InvoiceQrData | null;
  qrUnavailableReason?: QrUnavailableReason | null;
  transferReports?: InvoiceTransferReport[];
  note: string | null;
  items: InvoiceItemRow[];
  payments: {
    id: number;
    amount: number;
    method: 'CASH' | 'BANK_TRANSFER' | 'VIETQR';
    paidAt: string;
    note: string | null;
  }[];
}

// -----------------------------------------------------------------------------
// TV1 — DASHBOARD (GET /dashboard/summary)
// -----------------------------------------------------------------------------

export interface DashboardOverdueInvoice {
  id: number;
  period: string;
  status: InvoiceStatus;
  totalAmount: number;
  paidAmount: number;
  remaining: number; // còn phải thu = totalAmount − paidAmount
  dueDate: string;
  room: Pick<Room, 'id' | 'name'> & { building: Pick<Building, 'id' | 'name'> };
  primaryTenant: Pick<Tenant, 'fullName' | 'phone'> | null;
}

export interface DashboardMaintenance {
  id: number;
  title: string;
  status: MaintenanceStatus;
  createdAt: string;
  room: Pick<Room, 'id' | 'name'> & { building: Pick<Building, 'name'> };
}

export interface DashboardSummary {
  rooms: Record<RoomStatus, number> & { total: number; occupancyRate: number }; // occupancyRate: % (0–100)
  collectedThisMonth: number;
  outstanding: number;
  overdueCount: number;
  overdueBalance: number;
  openMaintenanceCount: number;
  expiringContractsCount: number;
  expiringContracts: { id: number; endDate: string; roomName: string; tenantName: string | null }[];
  billing: { period: string; deadline: string; readings: number; generated: number; issued: number; paid: number };
  overdueInvoices: DashboardOverdueInvoice[]; // tối đa 5, quá hạn lâu nhất lên đầu
  recentMaintenance: DashboardMaintenance[]; // tối đa 5 sự cố chưa xử lý xong, mới nhất lên đầu
}

export type CronRunStatus = 'RUNNING' | 'COMPLETED' | 'FAILED';

export interface DraftJobSummary {
  period: string;
  buildings: number;
  created: number;
  issueCounts: InvoiceIssueCounts;
  failedBuildings: { buildingId: number; message: string }[];
}

export interface CronRun {
  id: number;
  jobName: string;
  trigger: 'SCHEDULED' | 'INTERNAL' | 'MANUAL';
  status: CronRunStatus;
  startedAt: string;
  finishedAt: string | null;
  summary: DraftJobSummary | null;
  errorMessage: string | null;
}

export type CronRunOutcome =
  | { status: 'COMPLETED'; runId: number; summary: DraftJobSummary }
  | { status: 'FAILED'; runId: number; error: string };
