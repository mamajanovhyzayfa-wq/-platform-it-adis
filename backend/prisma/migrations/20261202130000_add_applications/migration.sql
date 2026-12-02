-- Заявки с лендинга: «Хочу учиться» и «Хочу работать в ITadis».
CREATE TYPE "ApplicationType" AS ENUM ('STUDY', 'JOB');
CREATE TYPE "ApplicationStatus" AS ENUM ('NEW', 'REVIEWING', 'ACCEPTED', 'REJECTED');

CREATE TABLE "Application" (
    "id" TEXT NOT NULL,
    "type" "ApplicationType" NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "role" "RoleName" NOT NULL,
    "resumeUrl" TEXT,
    "experience" TEXT,
    "status" "ApplicationStatus" NOT NULL DEFAULT 'NEW',
    "consentAt" TIMESTAMP(3) NOT NULL,
    "processedById" TEXT,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Application_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Application_status_createdAt_idx" ON "Application"("status", "createdAt");
CREATE INDEX "Application_type_status_idx" ON "Application"("type", "status");
CREATE INDEX "Application_phone_idx" ON "Application"("phone");

ALTER TABLE "Application" ADD CONSTRAINT "Application_processedById_fkey" FOREIGN KEY ("processedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
