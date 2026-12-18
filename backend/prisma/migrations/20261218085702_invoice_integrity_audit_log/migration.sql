-- CreateEnum
CREATE TYPE "IntegrityAlgorithm" AS ENUM ('HMAC_SHA256', 'ED25519');

-- CreateEnum
CREATE TYPE "InvoiceAuditAction" AS ENUM ('DRAFT_CREATED_CRON', 'DRAFT_CREATED_MANUAL', 'DRAFT_EDITED', 'ISSUED', 'PAYMENT_APPLIED', 'CANCELLED', 'REMINDED');

-- CreateEnum
CREATE TYPE "AuditActorType" AS ENUM ('CRON', 'LANDLORD', 'TENANT', 'WEBHOOK');

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "integrityAlgorithm" "IntegrityAlgorithm",
ADD COLUMN     "integrityHash" TEXT,
ADD COLUMN     "integrityKeyVersion" INTEGER,
ADD COLUMN     "issuedSnapshot" JSONB;

-- CreateTable
CREATE TABLE "InvoiceAuditLog" (
    "id" SERIAL NOT NULL,
    "invoiceId" INTEGER NOT NULL,
    "seq" INTEGER NOT NULL,
    "action" "InvoiceAuditAction" NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorId" INTEGER,
    "payload" JSONB NOT NULL,
    "prevLogHash" TEXT,
    "logHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoiceAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceAuditLog_invoiceId_seq_key" ON "InvoiceAuditLog"("invoiceId", "seq");


-- Nhật ký kiểm toán chỉ được thêm: mọi UPDATE/DELETE đều bị từ chối ở tầng DB.
CREATE FUNCTION "invoice_audit_log_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'InvoiceAuditLog chỉ cho phép thêm dòng mới';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "InvoiceAuditLog_append_only"
  BEFORE UPDATE OR DELETE ON "InvoiceAuditLog"
  FOR EACH ROW EXECUTE FUNCTION "invoice_audit_log_append_only"();
