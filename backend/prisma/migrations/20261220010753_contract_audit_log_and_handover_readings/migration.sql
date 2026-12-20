-- CreateEnum
CREATE TYPE "ContractAuditAction" AS ENUM ('CREATED', 'UPDATED', 'ENDED', 'DELETED');

-- AlterTable
ALTER TABLE "Contract" ADD COLUMN     "moveInElectric" INTEGER,
ADD COLUMN     "moveInWater" INTEGER,
ADD COLUMN     "moveOutElectric" INTEGER,
ADD COLUMN     "moveOutWater" INTEGER;

-- CreateTable
CREATE TABLE "ContractAuditLog" (
    "id" SERIAL NOT NULL,
    "contractId" INTEGER NOT NULL,
    "roomId" INTEGER NOT NULL,
    "action" "ContractAuditAction" NOT NULL,
    "actorId" INTEGER NOT NULL,
    "reason" TEXT,
    "changes" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContractAuditLog_contractId_createdAt_idx" ON "ContractAuditLog"("contractId", "createdAt");

-- Nhật ký hợp đồng chỉ được thêm: mọi UPDATE/DELETE đều bị từ chối ở tầng DB.
CREATE FUNCTION "contract_audit_log_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ContractAuditLog chỉ cho phép thêm dòng mới';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ContractAuditLog_append_only"
  BEFORE UPDATE OR DELETE ON "ContractAuditLog"
  FOR EACH ROW EXECUTE FUNCTION "contract_audit_log_append_only"();
