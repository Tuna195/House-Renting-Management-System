CREATE TYPE "WebhookEventStatus" AS ENUM ('APPLIED', 'UNMATCHED');

CREATE TABLE "WebhookEvent" (
    "id" SERIAL NOT NULL,
    "externalId" TEXT NOT NULL,
    "status" "WebhookEventStatus" NOT NULL,
    "reason" TEXT NOT NULL,
    "ownerId" INTEGER,
    "invoiceId" INTEGER,
    "amount" INTEGER NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "paymentCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WebhookEvent_externalId_key" ON "WebhookEvent" ("externalId");
CREATE INDEX "WebhookEvent_ownerId_status_createdAt_idx" ON "WebhookEvent" ("ownerId", "status", "createdAt");
ALTER TABLE "WebhookEvent" ADD CONSTRAINT "WebhookEvent_ownerId_fkey"
    FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
