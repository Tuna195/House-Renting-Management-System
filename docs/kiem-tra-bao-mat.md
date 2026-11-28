# Kiểm tra bảo mật lần 1 (TV2)

Ngày kiểm tra: 28/11/2026. Đây là báo cáo theo code review và kiểm thử có mock; chưa chạy request trên database demo đang hoạt động.

## Kết quả

| API | Thử gì | Kết quả | Đã sửa chưa |
|---|---|---|---|
| `GET /api/contracts/:id` | Chủ nhà B đọc ID hợp đồng của A | Test route mock xác nhận 404 và truy vấn luôn lọc theo `room.building.ownerId` | Có |
| `GET /api/contracts` | Không token / token khách thuê | Test xác nhận lần lượt 401 / 403, không gọi Prisma | Có |
| `PATCH /api/contracts/:id` | Số tiền sai kiểu/âm; danh sách người ở rỗng; số lượng dịch vụ âm | Test schema/route xác nhận 400 trước khi cập nhật | Có |
| `PATCH /api/contracts/:id` | Vượt `maxOccupants`, người ở không thuộc chủ nhà | Test service xác nhận 400, không thay danh sách người ở | Có |
| `PATCH /api/contracts/:id` | Gắn dịch vụ không hoạt động/khác tòa nhà | Test service xác nhận 400 trước khi thay dịch vụ | Có |
| `POST /api/tenants/:id/account` | Chủ nhà tạo tài khoản cho tenant của chủ nhà khác | Code review phát hiện thiếu kiểm tra `tenant.ownerId`; chưa chạy khai thác trên database | Chưa |
| Các API có ID khác của chủ nhà A | Request mẫu Owner B cho buildings, rooms, services, tenants, invoices, chỉ số, sự cố, thông báo | Có sẵn trong [`backend/security.http`](../backend/security.http), nhưng chưa thực thi với server/database demo thật | Chưa xác minh end-to-end |
| API chủ nhà | Token tenant / không token | Đã kiểm thử trên contracts; request mẫu bao gồm cả hai trường hợp | Một phần |
| Dữ liệu rỗng/âm/sai kiểu | Tạo building và contract từ `backend/security.http` | Request mẫu có sẵn; chưa gửi tới server thật | Chưa xác minh end-to-end |
| Frontend dependency audit (`npm audit --omit=dev`) | Kiểm tra dependency production | `follow-redirects` có advisory HIGH (GHSA-mrwp-f3q8-3g9p) | Chưa |
| Frontend dependency audit (`npm audit`) | Kiểm tra toàn bộ dependency | `vite` HIGH; `tinypool` CRITICAL; `@vitest/mocker` MODERATE; tổng 1 moderate, 2 high, 2 critical advisories | Chưa |

## Phát hiện cần theo dõi

`createTenantAccount()` tạo tài khoản mới rồi gán thẳng `tenant.userId` theo ID gửi lên mà không xác nhận tenant thuộc `ownerId` của người gọi. Cần lọc tenant theo cả `id` và `ownerId` trong transaction, đồng thời không cho ghi đè tài khoản đã gắn. Mức độ: HIGH, độ tin cậy 10/10. Chưa sửa trong thay đổi này.

Lỗi cập nhật dịch vụ hợp đồng được phát hiện trong review ban đầu đã được xử lý trong `updateContract()`: dịch vụ phải đang hoạt động và thuộc đúng building trước khi thay quan hệ.

Audit dependency phát hiện các advisory ở trên. Chưa chạy `npm audit fix`; thay đổi phiên bản Vitest có thể cần nâng major, nên cần một issue riêng để đánh giá tương thích.

## Kiểm thử đã chạy

- `backend`: `npm.cmd test -- src/modules/contracts` — đạt, 21 tests.
- `backend`: `npm.cmd run typecheck` — đạt.
- `frontend`: `npm.cmd test -- src/features/contracts/contractDates.test.ts` — đạt, 1 test.
- `frontend`: `npm.cmd run build` — đạt; Vite cảnh báo bundle chính lớn hơn 500 kB.

Để chạy thử phân quyền bằng hai chủ nhà trên DB demo, dùng REST Client mở [`backend/security.http`](../backend/security.http). Chỉ chạy các request thay đổi/xóa trên cơ sở dữ liệu demo dùng riêng; không dùng production.

`backend/.env` trỏ đến database Neon từ xa, vì vậy không đăng ký chủ nhà B hoặc gửi request có thể thay đổi/xóa dữ liệu trong phiên này.

## Issue theo dõi

Issue cho lỗ hổng `POST /tenants/:id/account` và advisory dependency chưa tạo được trong phiên này: môi trường không cung cấp thao tác tạo issue GitHub. Module phụ trách: tenants/auth và frontend/build; người được giao cần được chọn từ danh sách thành viên repository. Nhãn đề xuất: `bug`.
