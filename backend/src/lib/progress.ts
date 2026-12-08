import type { Prisma, PrismaClient } from '@prisma/client'

/** Клиент Prisma или транзакция: пересчёт работает в обоих контекстах. */
export type ProgressDb = PrismaClient | Prisma.TransactionClient

export interface StudentProgressSnapshot {
  totalLessons: number
  completedLessons: number
  progress: number
}

/**
 * Единая точка пересчёта прогресса ученика по курсу.
 *
 * Пересчитывает `CourseEnrollment.progress` и `StudentProgress` по фактически
 * завершённым опубликованным урокам. Вызывается при записи на курс, завершении
 * урока, seed и при чтении кабинета — поэтому сводная таблица не расходится с
 * детализацией в `LessonProgress`.
 */
export async function recomputeStudentProgress(
  db: ProgressDb,
  courseId: string,
  studentId: string,
  options: { lastLessonId?: string } = {},
): Promise<StudentProgressSnapshot> {
  const [totalLessons, completedLessons] = await Promise.all([
    db.lesson.count({ where: { module: { courseId }, publishedAt: { not: null } } }),
    db.lessonProgress.count({
      where: {
        studentId,
        status: 'COMPLETED',
        lesson: { module: { courseId }, publishedAt: { not: null } },
      },
    }),
  ])
  const progress = totalLessons === 0 ? 0 : Math.round((completedLessons / totalLessons) * 100)

  await db.studentProgress.upsert({
    where: { courseId_studentId: { courseId, studentId } },
    create: {
      courseId,
      studentId,
      totalLessons,
      completedLessons,
      progress,
      lastLessonId: options.lastLessonId ?? null,
    },
    update: {
      totalLessons,
      completedLessons,
      progress,
      ...(options.lastLessonId ? { lastLessonId: options.lastLessonId } : {}),
    },
  })

  await db.courseEnrollment.updateMany({
    where: { courseId, studentId },
    data: { progress, ...(progress === 100 ? { status: 'COMPLETED' as const } : {}) },
  })

  return { totalLessons, completedLessons, progress }
}
