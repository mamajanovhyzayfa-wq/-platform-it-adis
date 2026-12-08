-- CreateEnum
CREATE TYPE "BranchStatus" AS ENUM ('PROVISIONING', 'PENDING_ACTIVATION', 'ACTIVE', 'SUSPENDED', 'FAILED');

-- CreateEnum
CREATE TYPE "ProvisioningStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED');

-- CreateTable
CREATE TABLE "Branch" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "domainAliases" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "databaseUrl" TEXT NOT NULL,
    "storagePrefix" TEXT NOT NULL,
    "status" "BranchStatus" NOT NULL DEFAULT 'PROVISIONING',
    "locale" TEXT NOT NULL DEFAULT 'ru',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Bishkek',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "activatedAt" TIMESTAMP(3),
    "lastHealthAt" TIMESTAMP(3),
    "lastHealth" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Branch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BranchProvisioningRun" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "status" "ProvisioningStatus" NOT NULL DEFAULT 'RUNNING',
    "steps" JSONB NOT NULL DEFAULT '[]',
    "requestedBy" TEXT,
    "error" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "BranchProvisioningRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Branch_slug_key" ON "Branch"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Branch_domain_key" ON "Branch"("domain");

-- CreateIndex
CREATE UNIQUE INDEX "Branch_storagePrefix_key" ON "Branch"("storagePrefix");

-- CreateIndex
CREATE INDEX "Branch_status_idx" ON "Branch"("status");

-- CreateIndex
CREATE INDEX "BranchProvisioningRun_branchId_startedAt_idx" ON "BranchProvisioningRun"("branchId", "startedAt");

-- AddForeignKey
ALTER TABLE "BranchProvisioningRun" ADD CONSTRAINT "BranchProvisioningRun_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
