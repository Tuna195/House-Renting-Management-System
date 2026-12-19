# 🏠 Hệ thống quản lý vận hành và tính phí nhà cho thuê

Bài tập lớn môn Công nghệ Web — Nhóm ___ (4 thành viên)

Nền tảng web giúp **chủ nhà** quản lý tòa nhà, phòng, khách thuê, hợp đồng; ghi chỉ số điện nước, tự động tính và phát hành hóa đơn hằng tháng. **Khách thuê** xem và thanh toán hóa đơn online, gửi yêu cầu sửa chữa.

**Định hướng công nghệ Web:**
1. **Progressive Web App:** cài lên màn hình điện thoại, Web Push thông báo hóa đơn và nhắc nợ.
2. **Thanh toán VietQR và webhook:** tự động đối soát, gạch nợ khi khách chuyển khoản.
3. **Realtime (Socket.IO):** thông báo tức thời khi có sự cố hoặc thanh toán *(nếu kịp)*.

| Phần | Công nghệ |
|---|---|
| Frontend | React 19, Vite, TypeScript, Ant Design, TanStack Query, React Router |
| Backend | Node.js, Express 5, TypeScript, Prisma ORM, Zod, JWT |
| Database | PostgreSQL (Neon) |

---

## 📚 Bắt đầu từ đâu?

**Thành viên mới: đọc [`docs/README.md`](docs/README.md) trước.** Ở đó có kế hoạch 12 tuần, phân công và hướng dẫn chi tiết từng nhiệm vụ.

---

## ⚙️ Cài đặt lần đầu

### 0. Chuẩn bị
- [Node.js](https://nodejs.org) bản **LTS** (20 trở lên). Kiểm tra: `node -v`
- [Git](https://git-scm.com). Kiểm tra: `git --version`
- [VS Code](https://code.visualstudio.com), cài các extension mà VS Code gợi ý khi mở project
- Tài khoản [GitHub](https://github.com) và [Neon](https://neon.tech) (PostgreSQL miễn phí)

> ⚠️ **Không đặt project trong thư mục OneDrive/Google Drive/Dropbox.** Thư mục `node_modules` có hàng chục nghìn file, đồng bộ sẽ rất chậm và hay gây lỗi khóa file. Hãy clone vào thư mục thường, ví dụ `C:\code\quan-ly-tro`.

### 1. Clone code
```bash
git clone <link-repo-github-cua-nhom>
cd quan-ly-tro
```

### 2. Tạo database trên Neon
1. Đăng nhập https://neon.tech, tạo project mới. Region chọn **Singapore** cho gần.
2. Mục **Connection string**: copy chuỗi bắt đầu bằng `postgresql://...`
3. Mỗi thành viên dùng **database riêng của mình** khi phát triển, để không ghi đè dữ liệu của nhau.

### 3. Chạy backend (cửa sổ terminal 1)
```bash
cd backend
npm install
cp .env.example .env        # Windows PowerShell: copy .env.example .env
```
Mở `backend/.env`, dán chuỗi kết nối vào `DATABASE_URL` và đổi `JWT_SECRET` thành một chuỗi ngẫu nhiên dài. Sau đó:
```bash
npm run db:migrate          # tạo các bảng trong database
npm run db:seed             # tạo dữ liệu demo
npm run dev                 # chạy API tại http://localhost:4000/api
```
Kiểm tra: mở http://localhost:4000/api/health, thấy `{"status":"ok",...}` là được.

### 4. Chạy frontend (cửa sổ terminal 2)
```bash
cd frontend
npm install
npm run dev                 # mở http://localhost:5173
```

### 5. Đăng nhập bằng tài khoản demo

| Vai trò | Email | Mật khẩu |
|---|---|---|
| Chủ nhà | `chunha@demo.vn` | `123456` |
| Khách thuê | `khach@demo.vn` | `123456` |

*(Chỉ là dữ liệu demo do `backend/prisma/seed.ts` tạo, không dùng cho hệ thống thật.)*

### Bộ dữ liệu kiểm thử hóa đơn và điện nước

Bộ mở rộng tạo **5 tòa nhà, 156 phòng, 184 hồ sơ khách thuê, 274 hóa đơn và 522 bản ghi chỉ số**. Ba tòa thử cảnh báo cấu hình mỗi tòa có 8 phòng, 6 hợp đồng và hóa đơn ở hai kỳ. Tòa `Demo · tòa nhà trống` dành để kiểm tra danh sách không có dữ liệu. Dùng PostgreSQL cục bộ riêng có tên `hrms_sample`. Chạy từ `backend` sau khi tạo database và export `INVOICE_TEST_DATABASE_URL`:

```bash
DATABASE_URL="$INVOICE_TEST_DATABASE_URL" npx prisma migrate deploy
npm run db:seed:billing-demo
```

Trỏ API demo tới cùng database. Script in ID tòa nhà và các kỳ mẫu tính theo giờ Việt Nam ở lần tạo đầu tiên. Chạy lại giữ nguyên dữ liệu đã chỉnh sửa.

| Tài khoản | Dữ liệu |
| --- | --- |
| `billing.owner@example.test` | Chủ nhà quản lý toàn bộ bộ dữ liệu |
| `billing.p101@example.test` | Khách phòng P101, có người ở cùng và lịch sử thanh toán |
| `billing.p102@example.test` | Khách phòng P102, dùng để kiểm tra phạm vi hóa đơn của từng tài khoản |

Mật khẩu demo chung là `BillingDemo2026!`.

| Màn hình | Kịch bản có sẵn |
| --- | --- |
| **Hóa đơn** | Trong `Demo điện nước · 6 tầng`, kỳ `current` có đủ trạng thái và hơn 50 dòng. P101 đến hạn đúng ngày seed, P106 miễn thu, P107 có bản hủy và bản thay thế, P108 chưa gán tầng. Kỳ `overdue` có nợ quá hạn. Tìm `nguyen anh` để kiểm tra tìm tên không dấu. |
| **Tạo hóa đơn** | Kỳ `current` có phòng trống, thiếu chỉ số, hợp đồng giữa tháng hoặc nối tiếp, dịch vụ sai tòa, chỉ số cũ sai và hóa đơn đã tồn tại. Phạm vi tất cả tòa nhà có thêm cảnh báo cấu hình. Kỳ `next` có 120 phòng đủ điều kiện để chạy tạo và phát hành theo lô. |
| **Ghi chỉ số** | P101–P108 lần lượt dùng 0, 49, 50, 51, 99, 100, 101 và 175 kWh. P101 dùng 0 m³. Kỳ `current` có dòng đã khóa và dòng nháp sửa được. P901–P903 lần lượt minh họa lần ghi đầu, gợi ý từ tháng trước và gợi ý khi bỏ qua một tháng. P910 có chỉ số cuối nhỏ hơn đầu. P911 đạt giới hạn số nguyên và dùng nước gấp ba kỳ trước. |
| **Phòng và khách thuê** | Có phòng đang thuê, trống, bảo trì và chưa gán tầng. Có phòng nhiều người ở, khách đã trả phòng, khách chưa thuê và khách chưa có tài khoản cổng thuê. |

---

## 🧰 Lệnh thường dùng

| Thư mục | Lệnh | Tác dụng |
|---|---|---|
| backend | `npm run dev` | Chạy API, tự khởi động lại khi sửa code |
| backend | `npm test` | Chạy unit test (hàm tính tiền) |
| backend | `npm run typecheck` | Kiểm tra lỗi TypeScript |
| backend | `npm run db:migrate -- --name ten_thay_doi` | Sau khi sửa `schema.prisma`: tạo migration và cập nhật DB |
| backend | `npm run db:studio` | Mở giao diện xem và sửa dữ liệu trong DB |
| backend | `npm run db:reset` | ⚠️ Xóa sạch DB, tạo lại bảng và seed lại |
| frontend | `npm run dev` | Chạy giao diện |
| frontend | `npm run build` | Kiểm tra lỗi TypeScript và build bản production |
| frontend | `npm test` | Chạy regression frontend bằng Vitest, React Testing Library và jsdom |

---

## 🗂️ Cấu trúc thư mục

```
quan-ly-tro/
├── backend/
│   ├── prisma/
│   │   ├── schema.prisma        # Thiết kế database (các bảng)
│   │   ├── migrations/          # Lịch sử thay đổi DB (tự sinh, có commit)
│   │   └── seed.ts              # Dữ liệu demo
│   └── src/
│       ├── index.ts             # Điểm khởi động server
│       ├── app.ts               # Cấu hình Express
│       ├── routes.ts            # Gắn các module vào /api
│       ├── config/env.ts        # Đọc và kiểm tra file .env
│       ├── lib/prisma.ts        # Kết nối DB
│       ├── middlewares/         # auth (đăng nhập, phân quyền), validate, error-handler
│       ├── utils/
│       └── modules/             # MỖI TÍNH NĂNG MỘT THƯ MỤC
│           ├── auth/            # Đăng ký, đăng nhập
│           ├── buildings/       # ⭐ Module mẫu: copy cấu trúc này
│           └── billing/         # Hàm tính tiền và unit test
├── frontend/
│   └── src/
│       ├── api/                 # Hàm gọi API (mỗi module một file)
│       ├── features/            # MỖI TÍNH NĂNG MỘT THƯ MỤC
│       │   ├── auth/
│       │   └── buildings/       # ⭐ Trang mẫu: copy cấu trúc này
│       ├── layouts/             # Khung giao diện (menu, header)
│       ├── pages/               # Trang chung: Dashboard, 404...
│       ├── types/               # Kiểu dữ liệu, khớp với backend
│       ├── utils/               # formatVND, formatDate...
│       ├── navigation.tsx       # Menu và người phụ trách từng trang
│       └── router.tsx           # Khai báo đường dẫn các trang
├── docs/                        # 📚 Kế hoạch, phân công, hướng dẫn
└── CONVENTIONS.md               # Quy ước code chung (bắt buộc đọc)
```

---

## 🔐 Hồ sơ triển khai và dữ liệu cá nhân

Theo đặc tả 05 trong `docs/specs/cron-job/` (thư mục `docs/` không đưa lên Git).

| | Học tập / phát triển | Sản phẩm thật (production) |
| :--- | :--- | :--- |
| Database | PostgreSQL cục bộ hoặc Neon Singapore | PostgreSQL tại trung tâm dữ liệu ở Việt Nam |
| Dữ liệu | Chỉ dữ liệu giả từ seed, không nhập CCCD/SĐT thật | Dữ liệu thật của chủ nhà và khách thuê |
| Bản sao lưu, replica, log tập trung | Không bắt buộc | Đặt cùng hạ tầng tại Việt Nam, sao lưu có mã hóa |
| Biến môi trường | Bỏ trống các khóa, dùng khóa dev có sẵn | Nên đặt `INVOICE_INTEGRITY_SECRET`, `PII_ENCRYPTION_KEY` ngay từ đầu; bản thương mại thêm `REQUIRE_VN_DATA_RESIDENCY=true`, `DATA_REGION=VN`, `DB_HOST_ALLOWLIST` |

- Production thiếu `INVOICE_INTEGRITY_SECRET` hoặc `PII_ENCRYPTION_KEY` thì backend vẫn chạy, dẫn xuất khóa từ `JWT_SECRET` và ghi cảnh báo vào log. Đã chạy như vậy rồi thì đừng đổi `JWT_SECRET` hay thêm khóa riêng về sau, vì hóa đơn đã niêm phong sẽ báo sai lệch và CCCD cũ không giải mã được.
- Bản demo đồ án (Render + Neon Singapore) không đặt `REQUIRE_VN_DATA_RESIDENCY`. Bản thương mại đặt `true`: backend chặn khởi động nếu `DATA_REGION` khác `VN` hoặc host DB không nằm trong `DB_HOST_ALLOWLIST`.
- Số CCCD lưu dạng mã hóa AES-256-GCM; API chỉ trả `********1234`. Chủ nhà bấm **Xem** thì mới giải mã, mỗi lần xem ghi vào `PiiAccessLog`. Sau khi deploy migration lần đầu, chạy `npx tsx prisma/encrypt-tenant-id-numbers.ts` để mã hóa số cũ.
- Đặt sau reverse proxy thì cấu hình `app.set('trust proxy', ...)` để `AuthAuditLog` lưu đúng IP của người dùng.
- Cron dọn dữ liệu chạy 02:30 Chủ nhật: thông báo đã đọc quá 180 ngày, outbox đã gửi quá 14 ngày, `CronJobRun`, `InvoiceReminderLog`, `AuthAuditLog`, `PiiAccessLog` quá 24 tháng. Không bao giờ xóa hóa đơn, thanh toán, hợp đồng. Đổi thời hạn thì chạy thử với `RETENTION_DRY_RUN=true` trước.

## 🏦 Cấu hình mã QR chuyển khoản (VietQR demo)

Backend tự ghép chuỗi EMVCo/NAPAS247 và CRC16 (không gọi dịch vụ ngoài); frontend vẽ bằng `QRCode` (SVG) có sẵn của Ant Design. Seed mặc định **để trống** thông tin ngân hàng của tòa nhà.

| Biến môi trường (`backend/.env`) | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `VIETQR_MODE` | `demo` | `demo`: hiện nhãn cảnh báo và chỉ sinh QR cho tài khoản nằm trong `VIETQR_DEMO_ACCOUNTS`. `live`: tắt nhãn demo và bỏ danh sách cho phép. |
| `VIETQR_DEMO_ACCOUNTS` | trống | Danh sách `BIN:STK` cách nhau bởi dấu phẩy (ví dụ `970436:0000000000`). **Không commit số tài khoản thật vào repo** — chỉ khai báo trong `backend/.env` cục bộ hoặc biến môi trường khi triển khai. |

- Tài khoản nhận tiền được niêm phong vào `issuedSnapshot` lúc phát hành hóa đơn; đổi tài khoản tòa nhà sẽ ghi `BankAccountAuditLog` (che giữa số tài khoản) và thông báo cho chủ nhà. Nếu chọn tài khoản cũ ngừng nhận, các hóa đơn chưa trả đủ được nối thêm dòng nhật ký `PAYMENT_INSTRUCTION_CHANGED`.
- Hóa đơn bị sai lệch toàn vẹn (`TAMPERED`) sẽ không hiển thị mã QR.
- Hướng nâng cấp khi chạy chính thức: đặt `VIETQR_MODE=live`, thay hoặc bổ sung `buildVietQrPayload` (tại chú thích `shortcut:` trong `backend/src/modules/invoices/vietqr.ts`) bằng API VietQR để tra tên tài khoản, gắn webhook ngân hàng đối soát theo `findPaymentCode()`, và đối chiếu chuỗi QR với đặc tả NAPAS chính thức.

## 🆘 Lỗi thường gặp

| Lỗi | Cách sửa |
|---|---|
| `❌ File backend/.env thiếu hoặc sai` | Chưa tạo `backend/.env` hoặc thiếu biến. Xem bước 3 |
| `Can't reach database server` | Sai `DATABASE_URL`, hoặc database Neon đang "ngủ" (đợi vài giây rồi thử lại) |
| Frontend báo "Không kết nối được máy chủ" | Backend chưa chạy. Mở terminal 1 kiểm tra |
| `EADDRINUSE: port 4000` | Đang có một backend khác chạy. Tắt terminal cũ hoặc đổi `PORT` |
| Kéo code mới về bị lỗi thiếu bảng hoặc cột | Chạy `npm run db:migrate` (có người vừa sửa schema) |
| Kéo code mới về bị lỗi thiếu thư viện | Chạy `npm install` ở thư mục đó |
| Seed lỗi `has no equivalent in encoding "WIN1252"` | Chỉ gặp khi dùng PostgreSQL cài trên Windows: database phải tạo với encoding **UTF8** (`CREATE DATABASE ten_db ENCODING 'UTF8' TEMPLATE template0;`). Neon luôn là UTF8 |

### Kiểm thử bản nháp chỉ số điện nước

Chạy `npm --prefix frontend test` từ root. Test dùng API giả và promise điều khiển được để
kiểm tra đổi tòa/tháng khi đang lưu, chỉnh sửa mới sau khi gửi, phản hồi ngược thứ tự,
chặn request trùng cùng scope và giữ dữ liệu khi lưu thất bại; không cần kết nối database.
Bản nháp được giữ riêng theo tòa nhà/tháng trong phiên mở trang, không lưu qua reload hoặc rời trang.
Khóa request chỉ áp dụng trong trang hiện tại; không thay thế kiểm soát ghi đồng thời giữa nhiều tab/tài khoản ở backend.
