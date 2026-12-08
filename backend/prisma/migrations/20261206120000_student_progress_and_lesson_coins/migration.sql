-- Новое значение источника монет: награда за завершённый урок.
ALTER TYPE "CoinSource" ADD VALUE 'LESSON';

-- Сводный прогресс ученика по курсу.
CREATE TABLE "StudentProgress" (
  "id" TEXT NOT NULL,
  "courseId" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "completedLessons" INTEGER NOT NULL DEFAULT 0,
  "totalLessons" INTEGER NOT NULL DEFAULT 0,
  "progress" INTEGER NOT NULL DEFAULT 0,
  "lastLessonId" TEXT,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastActivityAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "StudentProgress_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StudentProgress_courseId_studentId_key" ON "StudentProgress"("courseId", "studentId");
CREATE INDEX "StudentProgress_studentId_lastActivityAt_idx" ON "StudentProgress"("studentId", "lastActivityAt");

ALTER TABLE "StudentProgress"
  ADD CONSTRAINT "StudentProgress_courseId_fkey"
  FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "StudentProgress"
  ADD CONSTRAINT "StudentProgress_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
