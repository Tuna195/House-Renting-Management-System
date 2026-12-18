-- CreateEnum
CREATE TYPE "CronJobStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "CronTrigger" AS ENUM ('SCHEDULED', 'INTERNAL', 'MANUAL');

-- CreateTable
CREATE TABLE "CronJobRun" (
    "id" SERIAL NOT NULL,
    "jobName" TEXT NOT NULL,
    "runKey" TEXT NOT NULL,
    "trigger" "CronTrigger" NOT NULL,
    "ownerId" INTEGER,
    "status" "CronJobStatus" NOT NULL DEFAULT 'RUNNING',
    "leaseToken" UUID NOT NULL,
    "leaseExpiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "summary" JSONB,
    "errorMessage" TEXT,

    CONSTRAINT "CronJobRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CronJobRun_ownerId_startedAt_idx" ON "CronJobRun"("ownerId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CronJobRun_jobName_runKey_key" ON "CronJobRun"("jobName", "runKey");
