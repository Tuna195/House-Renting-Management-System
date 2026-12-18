-- Phiên bản hóa đơn trong cùng kỳ. Dữ liệu cũ vốn duy nhất theo (contractId, period) nên đều là bản 1.
ALTER TABLE "Invoice" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_contractId_period_revision_key" ON "Invoice"("contractId", "period", "revision");

-- Viết tay (Prisma 6 chưa hỗ trợ partial index): mỗi hợp đồng, mỗi kỳ chỉ có một hóa đơn chưa hủy.
CREATE UNIQUE INDEX "Invoice_one_active_per_period_key" ON "Invoice"("contractId", "period") WHERE "status" <> 'CANCELLED';

-- DropIndex
DROP INDEX "Invoice_contractId_period_key";
