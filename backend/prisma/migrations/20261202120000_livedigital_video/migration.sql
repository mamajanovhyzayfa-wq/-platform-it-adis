-- Видеопровайдер переведён с LiveKit (собственный SFU + Egress) на LiveDigital.
-- Комната хранит идентификатор комнаты в пространстве провайдера,
-- запись — идентификатор облачной записи LiveDigital.

ALTER TABLE "VideoRoom" ALTER COLUMN "provider" SET DEFAULT 'livedigital';
UPDATE "VideoRoom" SET "provider" = 'livedigital' WHERE "provider" = 'livekit';

ALTER TABLE "VideoRoom" ADD COLUMN "providerRoomId" TEXT;
CREATE UNIQUE INDEX "VideoRoom_providerRoomId_key" ON "VideoRoom"("providerRoomId");

ALTER TABLE "VideoRecording" RENAME COLUMN "egressId" TO "providerRecordId";
ALTER INDEX "VideoRecording_egressId_key" RENAME TO "VideoRecording_providerRecordId_key";
