import { Router } from 'express'
import { prisma } from '../../lib/prisma.js'
import { notFound } from '../../lib/errors.js'
import { requireAuth, requireRole } from '../../middleware/auth.js'
import { currentTenant } from '../../tenant/tenant-context.js'

export const studentRouter = Router()

/**
 * Кабинет ученика одним запросом: курсы с прогрессом, доступные тесты,
 * баланс и история IT Coins, ближайшее занятие.
 *
 * Всё считается на сервере из БД филиала текущего запроса, поэтому клиент
 * получает уже готовые значения прогресса и не может их подделать.
 */
studentRouter.get('/dashboard', requireAuth, requireRole('STUDENT'), async (req, res) => {
  const db = currentTenant()?.prisma ?? prisma
  const userId = req.auth!.userId

  const [user, enrollments, balance, transactions, aggregated, nextClass] = await Promise.all([
    db.user.findUnique({
      where: { id: userId },
      select: { id: true, firstName: true, lastName: true, email: true },
    }),
    db.courseEnrollment.findMany({
      where: { studentId: userId },
      orderBy: { enrolledAt: 'desc' },
      include: {
        course: {
          include: {
            category: { select: { id: true, slug: true, title: true, icon: true } },
            teacher: { select: { id: true, firstName: true, lastName: true } },
            modules: {
              orderBy: { position: 'asc' },
              include: {
                lessons: {
                  where: { publishedAt: { not: null } },
                  orderBy: { position: 'asc' },
                  select: {
                    id: true,
                    title: true,
                    durationMinutes: true,
                    progress: { where: { studentId: userId }, select: { status: true } },
                  },
                },
              },
            },
          },
        },
      },
    }),
    db.coinBalance.findUnique({ where: { userId }, select: { balance: true } }),
    db.coinTransaction.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 10,
      select: { id: true, amount: true, reason: true, sourceType: true, createdAt: true },
    }),
    db.coinTransaction.aggregate({
      where: { userId, amount: { gt: 0 } },
      _sum: { amount: true },
    }),
    db.schedule.findFirst({
      where: { endsAt: { gt: new Date() }, course: { enrollments: { some: { studentId: userId } } } },
      orderBy: { startsAt: 'asc' },
      include: { course: { select: { id: true, title: true } } },
    }),
  ])

  if (!user) throw notFound('Ученик не найден')

  const courses = enrollments.map((enrollment) => {
    const lessons = enrollment.course.modules.flatMap((module) =>
      module.lessons.map((lesson) => ({ ...lesson, moduleTitle: module.title })),
    )
    const completed = lessons.filter((lesson) => lesson.progress.some((p) => p.status === 'COMPLETED')).length
    const nextLesson = lessons.find((lesson) => !lesson.progress.some((p) => p.status === 'COMPLETED')) ?? null

    return {
      id: enrollment.course.id,
      title: enrollment.course.title,
      slug: enrollment.course.slug,
      description: enrollment.course.description,
      coverUrl: enrollment.course.coverUrl,
      level: enrollment.course.level,
      status: enrollment.status,
      category: enrollment.course.category,
      teacher: `${enrollment.course.teacher.firstName} ${enrollment.course.teacher.lastName}`.trim(),
      progress: lessons.length === 0 ? 0 : Math.round((completed / lessons.length) * 100),
      completedLessons: completed,
      lessonsCount: lessons.length,
      durationMinutes: lessons.reduce((sum, lesson) => sum + lesson.durationMinutes, 0),
      nextLesson: nextLesson
        ? {
            id: nextLesson.id,
            title: nextLesson.title,
            moduleTitle: nextLesson.moduleTitle,
            durationMinutes: nextLesson.durationMinutes,
          }
        : null,
    }
  })

  const tests = await db.test.findMany({
    where: {
      isPublished: true,
      course: { enrollments: { some: { studentId: userId } } },
    },
    orderBy: { createdAt: 'desc' },
    include: {
      course: { select: { id: true, title: true } },
      _count: { select: { questions: true } },
      attempts: {
        where: { studentId: userId },
        select: { id: true, status: true, score: true },
      },
    },
  })

  const activeCourses = courses.filter((course) => course.status !== 'COMPLETED')
  const totalLessons = activeCourses.reduce((sum, course) => sum + course.lessonsCount, 0)
  const completedLessons = activeCourses.reduce((sum, course) => sum + course.completedLessons, 0)

  res.json({
    profile: user,
    coins: {
      balance: balance?.balance ?? 0,
      earned: aggregated._sum.amount ?? 0,
      history: transactions,
    },
    courses,
    tests: tests.map((test) => {
      const finished = test.attempts.filter((attempt) => attempt.status !== 'IN_PROGRESS')
      const bestScore = finished.reduce((best, attempt) => Math.max(best, attempt.score ?? 0), 0)
      return {
        id: test.id,
        title: test.title,
        description: test.description,
        course: test.course,
        questionsCount: test._count.questions,
        timeLimitMinutes: test.timeLimitMinutes,
        passingScore: test.passingScore,
        attemptsAllowed: test.attemptsAllowed,
        myAttempts: finished.length,
        bestScore,
        hasActiveAttempt: test.attempts.some((attempt) => attempt.status === 'IN_PROGRESS'),
      }
    }),
    stats: {
      activeCourses: activeCourses.length,
      completedCourses: courses.length - activeCourses.length,
      totalLessons,
      completedLessons,
      overallProgress:
        activeCourses.length === 0
          ? 0
          : Math.round(activeCourses.reduce((sum, course) => sum + course.progress, 0) / activeCourses.length),
    },
    nextClass: nextClass
      ? {
          id: nextClass.id,
          title: nextClass.title,
          startsAt: nextClass.startsAt,
          endsAt: nextClass.endsAt,
          timezone: nextClass.timezone,
          course: nextClass.course,
        }
      : null,
  })
})
