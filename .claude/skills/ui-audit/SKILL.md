---
name: ui-audit
description: Soát UI/UX theo chuẩn WCAG 2.2 AA, 10 nguyên tắc Nielsen và Ant Design Guidelines, xuất báo cáo lỗi xếp theo mức độ. Dùng khi người dùng nói "soát UI", "kiểm tra UI", "UI có thuận tiện không", "audit UI/UX", "accessibility", "WCAG", "heuristic", hoặc gọi /ui-audit.
---

# Soát UI/UX theo chuẩn

Frontend: React 19 + Ant Design 6 + Vite, nằm ở `frontend/src` (trang trong `pages/`, `features/`; layout trong `layouts/`; menu trong `navigation.tsx`; route trong `router.tsx`).

## Phạm vi

- Người dùng chỉ định màn/tính năng → chỉ soát phần đó.
- Không chỉ định → soát các file UI thay đổi so với nhánh `dev` (`git diff dev --name-only -- frontend/src`). Không có thay đổi thì hỏi soát màn nào.

## Chuẩn áp dụng

### 1. WCAG 2.2 mức AA (bắt buộc)
- Tương phản: chữ thường ≥ 4.5:1, chữ lớn/icon ≥ 3:1. Không dùng màu xám nhạt cho nội dung chính.
- Mọi input có label (`Form.Item label` hoặc `aria-label`); nút chỉ có icon phải có `aria-label` hoặc `Tooltip` + nhãn.
- Dùng được bằng bàn phím: không gắn `onClick` lên `div`/`span` không focus được; dùng `Button`/`a`.
- Không chỉ dùng màu để truyền trạng thái (trạng thái hoá đơn, phòng): kèm chữ hoặc icon.
- Vùng bấm ≥ 24×24px; ảnh có `alt`; bảng có tiêu đề cột rõ ràng.
- Thông báo lỗi form nói rõ sai gì và sửa thế nào.

### 2. 10 nguyên tắc Nielsen
1. Hiển thị trạng thái hệ thống: có loading, có báo thành công/thất bại sau thao tác.
2. Khớp với thế giới thực: thuật ngữ quen với chủ trọ/khách thuê, định dạng tiền VND, ngày dd/MM/yyyy.
3. Người dùng kiểm soát: có Huỷ/Quay lại; thao tác xoá/phát hành/thu tiền có xác nhận (`Popconfirm`/`Modal.confirm`).
4. Nhất quán: cùng hành động thì cùng tên, cùng vị trí, cùng màu nút giữa các màn.
5. Phòng lỗi: validate ngay khi nhập, disable nút khi chưa hợp lệ hoặc đang gửi (chống bấm hai lần).
6. Nhận biết hơn ghi nhớ: dùng Select/AutoComplete thay vì bắt nhập ID; giữ bộ lọc khi quay lại.
7. Linh hoạt: tìm kiếm, lọc, sắp xếp ở danh sách dài.
8. Tối giản: mỗi màn một hành động chính (`type="primary"` chỉ một nút).
9. Giúp phục hồi lỗi: lỗi API hiển thị bằng tiếng Việt dễ hiểu, không lộ stack/mã kỹ thuật.
10. Trợ giúp: trạng thái trống (`Empty`) có hướng dẫn bước tiếp theo.

### 3. Ant Design Guidelines
- Dùng component antd có sẵn thay vì tự viết; dùng token theme thay vì mã màu cứng.
- Khoảng cách theo bội số 8px (`Space`, `Flex gap`); form dài chia nhóm.
- Phản hồi: `message` cho thao tác nhẹ, `notification`/`Modal` cho việc quan trọng.
- Responsive: bảng có `scroll={{ x }}` trên màn nhỏ; layout không vỡ ở 375px.

## Cách làm

1. Đọc code các màn trong phạm vi (component trang + form + bảng liên quan).
2. Nếu dự án đã cài `@axe-core/playwright` và app đang chạy: quét bằng tag `wcag2a, wcag2aa, wcag22aa` và gộp kết quả vào báo cáo. Chưa cài thì chỉ soát bằng code, ghi rõ điều đó; không tự cài nếu người dùng chưa đồng ý.
3. Nếu có công cụ trình duyệt và người dùng muốn: mở app, đi qua luồng chính, thử ở độ rộng 375px và 1440px.
4. Không sửa code trong lúc soát. Sửa chỉ khi người dùng yêu cầu.

## Báo cáo

Viết tiếng Việt, xếp từ nặng đến nhẹ:

- **Nghiêm trọng**: chặn người dùng hoặc vi phạm WCAG A/AA (không bấm được, mất dữ liệu, không đọc được).
- **Nên sửa**: gây khó dùng, vi phạm Nielsen/antd rõ ràng.
- **Gợi ý**: cải thiện nhỏ.

Mỗi mục gồm: `file:dòng`, chuẩn bị vi phạm (ví dụ "WCAG 1.4.3" hoặc "Nielsen #5"), người dùng gặp gì, cách sửa ngắn gọn.

Cuối báo cáo ghi rõ: đã soát những màn nào, phần nào chưa kiểm (ví dụ chưa chạy axe, chưa thử trên trình duyệt thật).
