-- This is an empty migration.

-- Phân loại thông báo cũ (tạo trước khi có cột category) để tab lọc Hóa đơn / Sự cố thấy được chúng.
UPDATE "Notification" SET "category" = 'PAYMENT_RECEIVED'
  WHERE "category" = 'GENERAL' AND "title" = 'Đã ghi nhận thanh toán' AND "link" LIKE '/portal/invoices/%';
UPDATE "Notification" SET "category" = 'INVOICE_ISSUED'
  WHERE "category" = 'GENERAL' AND "title" LIKE 'Hóa đơn tháng %' AND "link" LIKE '/portal/invoices/%';
UPDATE "Notification" SET "category" = 'MAINTENANCE'
  WHERE "category" = 'GENERAL' AND "link" IN ('/maintenance', '/portal/maintenance');
