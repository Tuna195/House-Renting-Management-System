-- AlterEnum
ALTER TYPE "InvoiceAuditAction" ADD VALUE 'PAYMENT_INSTRUCTION_CHANGED';
ALTER TYPE "InvoiceAuditAction" ADD VALUE 'TENANT_TRANSFER_REPORTED';

-- AlterTable
ALTER TABLE "Building" ADD COLUMN     "bankAccountName" TEXT,
ADD COLUMN     "bankAccountNo" TEXT,
ADD COLUMN     "bankBin" TEXT;

-- CreateTable
CREATE TABLE "BankAccountAuditLog" (
    "id" SERIAL NOT NULL,
    "buildingId" INTEGER NOT NULL,
    "actorId" INTEGER NOT NULL,
    "oldBankBin" TEXT,
    "newBankBin" TEXT,
    "oldAccountNoMasked" TEXT,
    "newAccountNoMasked" TEXT,
    "oldAccountName" TEXT,
    "newAccountName" TEXT,
    "oldAccountStillValid" BOOLEAN,
    "affectedInvoiceCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankAccountAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BankAccountAuditLog_buildingId_createdAt_idx" ON "BankAccountAuditLog"("buildingId", "createdAt");

-- CreateIndex
CREATE INDEX "BankAccountAuditLog_actorId_createdAt_idx" ON "BankAccountAuditLog"("actorId", "createdAt");
