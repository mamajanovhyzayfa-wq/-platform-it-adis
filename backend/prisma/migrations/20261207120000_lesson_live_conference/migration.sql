-- AlterTable
ALTER TABLE "Lesson" ADD COLUMN "liveDigitalRoomId" TEXT,
ADD COLUMN "isConferenceActive" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "createConference" BOOLEAN NOT NULL DEFAULT false;
