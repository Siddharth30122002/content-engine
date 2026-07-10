-- CreateEnum
CREATE TYPE "ContentScheduleStatus" AS ENUM ('NONE', 'SCHEDULED', 'ERROR');

-- CreateTable
CREATE TABLE "ContentPost" (
    "id" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "folder" TEXT NOT NULL,
    "outputDir" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "angle" TEXT,
    "score" INTEGER,
    "virality" INTEGER,
    "educationalValue" INTEGER,
    "indianRelevance" INTEGER,
    "saveSharePotential" INTEGER,
    "rationale" TEXT,
    "caption" TEXT,
    "scheduleStatus" "ContentScheduleStatus" NOT NULL DEFAULT 'NONE',
    "scheduledAt" TIMESTAMP(3),
    "scheduledAtIndia" TEXT,
    "bufferPostId" TEXT,
    "bufferStatus" TEXT,
    "bufferChannelId" TEXT,
    "cloudinaryUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "scheduleError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContentPost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ContentPost_outputDir_key" ON "ContentPost"("outputDir");

-- CreateIndex
CREATE INDEX "ContentPost_date_idx" ON "ContentPost"("date");

-- CreateIndex
CREATE INDEX "ContentPost_scheduleStatus_idx" ON "ContentPost"("scheduleStatus");
