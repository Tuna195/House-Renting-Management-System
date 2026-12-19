-- CreateEnum
CREATE TYPE "NotificationCategory" AS ENUM ('GENERAL', 'INVOICE_DRAFT_DIGEST', 'INVOICE_ISSUED', 'INVOICE_DUE_REMINDER', 'INVOICE_OVERDUE_REMINDER', 'INVOICE_OVERDUE_DIGEST', 'PAYMENT_RECEIVED', 'MAINTENANCE');

-- CreateEnum
CREATE TYPE "ReminderStage" AS ENUM ('UPCOMING', 'DUE_TODAY', 'OVERDUE');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('IN_APP', 'WEB_PUSH', 'EMAIL');

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "lastRemindedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "category" "NotificationCategory" NOT NULL DEFAULT 'GENERAL',
ADD COLUMN     "dedupeKey" TEXT,
ADD COLUMN     "metadata" JSONB;

-- CreateTable
CREATE TABLE "InvoiceReminderLog" (
    "id" SERIAL NOT NULL,
    "invoiceId" INTEGER NOT NULL,
    "stage" "ReminderStage" NOT NULL,
    "cycleBucket" TEXT NOT NULL,
    "channel" "NotificationChannel" NOT NULL DEFAULT 'IN_APP',
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recipientCount" INTEGER NOT NULL DEFAULT 0,
    "skippedNoAccount" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "InvoiceReminderLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InvoiceReminderLog_invoiceId_stage_sentAt_idx" ON "InvoiceReminderLog"("invoiceId", "stage", "sentAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceReminderLog_invoiceId_stage_cycleBucket_key" ON "InvoiceReminderLog"("invoiceId", "stage", "cycleBucket");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_dedupeKey_key" ON "Notification"("dedupeKey");

-- AddForeignKey
ALTER TABLE "InvoiceReminderLog" ADD CONSTRAINT "InvoiceReminderLog_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

