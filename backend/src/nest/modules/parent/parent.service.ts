import { Inject, Injectable } from '@nestjs/common'
import type { RoleName } from '@prisma/client'
import { forbidden } from '../../../lib/errors.js'
import { PrismaService } from '../../prisma/prisma.service.js'

const dateFormat = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' })

/** Полное название месяца для отчёта: «декабрь 2026». */
function monthLabel(year: number, month: number): string {
  return dateFormat.format(new Date(Date.UTC(year, month, 15))).replace(' г.', '')
}

/** Ключ месяца в формате YYYY-MM: по нему строки отчёта сопоставляются с датами. */
function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

/**
 * Кабинет родителя.
 *
 * Родитель видит только своих детей: связь берётся из `ParentStudentLink`
 * по `userId` из токена, а `studentId` клиент передать не может — сервер сам
 * определяет, чьи оценки, посещаемость и баланс возвращать.
 */
@Injectable()
export class ParentService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async dashboard(userId: string, role: RoleName) {
    if (role !== 'PARENT') throw forbidden('Раздел доступен родителю')

    const parent = await this.prisma.client.parent.findUnique({
      where: { userId },
      select: {
        workplace: true,
        user: { select: { firstName: true, lastName: true, email: true, phone: true } },
        childLinks: {
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
          select: {
            relation: true,
            isPrimary: true,
            verifiedAt: true,
            student: {
              select: {
                gradeLevel: true,
                schoolName: true,
                user: { select: { id: true, firstName: true, lastName: true, email: true, avatarUrl: true } },
              },
            },
          },
        },
      },
    })

    if (!parent) throw forbidden('Профиль родителя не найден')

    const children = await Promise.all(
      parent.childLinks.map((link) =>
        this.childSnapshot({
          userId: link.student.user.id,
          firstName: link.student.user.firstName,
          lastName: link.student.user.lastName,
          email: link.student.user.email,
          avatarUrl: link.student.user.avatarUrl,
          gradeLevel: link.student.gradeLevel,
          schoolName: link.student.schoolName,
          relation: link.relation,
          isPrimary: link.isPrimary,
          verified: link.verifiedAt !== null,
        }),
      ),
    )

    return {
      parent: {
        name: `${parent.user.firstName} ${parent.user.lastName}`.trim(),
        email: parent.user.email,
        phone: parent.user.phone,
        workplace: parent.workplace,
      },
      children,
      generatedAt: new Date().toISOString(),
    }
  }

  /** Снимок по одному ребёнку: учёба, посещаемость, месячные отчёты и IT Coins. */
  private async childSnapshot(child: {
    userId: string
    firstName: string
    lastName: string
    email: string
    avatarUrl: string | null
    gradeLevel: number | null
    schoolName: string | null
    relation: string
    isPrimary: boolean
    verified: boolean
  }) {
    const studentId = child.userId
    const now = new Date()
    const reportStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1))

    const [
      enrollments,
      completedLessons,
      submissions,
      attempts,
      attendanceHistory,
      pastLessons,
      attendedPast,
      coinBalance,
      coinEarned,
      coinSpent,
      coinHistory,
      lessonsPerMonth,
      homeworkPerMonth,
      testsPerMonth,
      attendancePerMonth,
      overdueHomework,
    ] = await Promise.all([
      this.prisma.client.courseEnrollment.findMany({
        where: { studentId },
        orderBy: { enrolledAt: 'desc' },
        select: {
          id: true,
          status: true,
          progress: true,
          course: {
            select: {
              id: true,
              title: true,
              level: true,
              teacher: { select: { firstName: true, lastName: true } },
              modules: {
                select: {
                  lessons: {
                    where: { publishedAt: { not: null } },
                    select: { id: true, durationMinutes: true },
                  },
                },
              },
            },
          },
        },
      }),
      this.prisma.client.lessonProgress.findMany({
        where: { studentId, status: 'COMPLETED' },
        select: { lesson: { select: { module: { select: { courseId: true } } } } },
      }),
      this.prisma.client.homeworkSubmission.findMany({
        where: { studentId, score: { not: null } },
        orderBy: { submittedAt: 'desc' },
        take: 10,
        select: {
          id: true,
          score: true,
          status: true,
          submittedAt: true,
          reviewedAt: true,
          homework: { select: { title: true, maxScore: true, course: { select: { title: true } } } },
        },
      }),
      this.prisma.client.testAttempt.findMany({
        where: { studentId, status: { not: 'IN_PROGRESS' }, score: { not: null } },
        orderBy: { submittedAt: 'desc' },
        take: 10,
        select: {
          id: true,
          score: true,
          submittedAt: true,
          test: { select: { title: true, passingScore: true, course: { select: { title: true } } } },
        },
      }),
      this.prisma.client.attendance.findMany({
        where: { userId: studentId },
        orderBy: { joinedAt: 'desc' },
        take: 10,
        select: {
          id: true,
          joinedAt: true,
          leftAt: true,
          durationSeconds: true,
          schedule: {
            select: { id: true, title: true, startsAt: true, endsAt: true, course: { select: { title: true } } },
          },
        },
      }),
      this.prisma.client.schedule.count({
        where: {
          endsAt: { lt: now },
          status: { not: 'CANCELLED' },
          course: { enrollments: { some: { studentId } } },
        },
      }),
      this.prisma.client.attendance.count({
        where: {
          userId: studentId,
          schedule: { endsAt: { lt: now }, status: { not: 'CANCELLED' } },
        },
      }),
      this.prisma.client.coinBalance.findUnique({ where: { userId: studentId }, select: { balance: true } }),
      this.prisma.client.coinTransaction.aggregate({
        where: { userId: studentId, amount: { gt: 0 } },
        _sum: { amount: true },
      }),
      this.prisma.client.coinTransaction.aggregate({
        where: { userId: studentId, amount: { lt: 0 } },
        _sum: { amount: true },
      }),
      this.prisma.client.coinTransaction.findMany({
        where: { userId: studentId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 10,
        select: { id: true, amount: true, reason: true, sourceType: true, createdAt: true },
      }),
      this.prisma.client.lessonProgress.findMany({
        where: { studentId, status: 'COMPLETED', completedAt: { gte: reportStart } },
        select: { completedAt: true },
      }),
      this.prisma.client.homeworkSubmission.findMany({
        where: { studentId, submittedAt: { gte: reportStart } },
        select: { submittedAt: true, reviewedAt: true, score: true, homework: { select: { maxScore: true } } },
      }),
      this.prisma.client.testAttempt.findMany({
        where: { studentId, submittedAt: { gte: reportStart }, status: { not: 'IN_PROGRESS' } },
        select: { submittedAt: true, score: true },
      }),
      this.prisma.client.attendance.findMany({
        where: { userId: studentId, joinedAt: { gte: reportStart } },
        select: { joinedAt: true },
      }),
      this.prisma.client.homework.count({
        where: {
          dueAt: { lt: now },
          course: { enrollments: { some: { studentId } } },
          submissions: { none: { studentId } },
        },
      }),
    ])

    const lessonsByCourse = new Map<string, number>()
    for (const item of completedLessons) {
      const courseId = item.lesson.module.courseId
      lessonsByCourse.set(courseId, (lessonsByCourse.get(courseId) ?? 0) + 1)
    }

    const courses = enrollments.map((enrollment) => {
      const lessons = enrollment.course.modules.flatMap((module) => module.lessons)
      const completed = lessonsByCourse.get(enrollment.course.id) ?? 0
      return {
        id: enrollment.course.id,
        title: enrollment.course.title,
        level: enrollment.course.level,
        status: enrollment.status,
        teacher: `${enrollment.course.teacher.firstName} ${enrollment.course.teacher.lastName}`.trim(),
        progress: lessons.length === 0 ? 0 : Math.round((completed / lessons.length) * 100),
        completedLessons: completed,
        lessonsCount: lessons.length,
        durationMinutes: lessons.reduce((sum, lesson) => sum + lesson.durationMinutes, 0),
      }
    })

    const activeCourses = courses.filter((course) => course.status !== 'COMPLETED')
    const totalLessons = activeCourses.reduce((sum, course) => sum + course.lessonsCount, 0)
    const completedTotal = activeCourses.reduce((sum, course) => sum + course.completedLessons, 0)

    // Отчёты: три последних месяца, включая текущий. Пустые месяцы не скрываются —
    // родитель видит и периоды без активности.
    const months: Array<{ key: string; label: string }> = []
    for (let offset = 2; offset >= 0; offset -= 1) {
      const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1))
      months.push({ key: monthKey(date), label: monthLabel(date.getUTCFullYear(), date.getUTCMonth()) })
    }

    const reports = months.map((month, index) => {
      const submitted = homeworkPerMonth.filter((item) => monthKey(item.submittedAt) === month.key)
      const reviewed = submitted.filter((item) => item.score !== null)
      const tests = testsPerMonth.filter((item) => item.submittedAt && monthKey(item.submittedAt) === month.key)
      const lessons = lessonsPerMonth.filter((item) => item.completedAt && monthKey(item.completedAt) === month.key)
      const attended = attendancePerMonth.filter((item) => monthKey(item.joinedAt) === month.key)
      const average = (values: number[]) =>
        values.length === 0 ? 0 : Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)

      return {
        month: month.key,
        label: month.label,
        current: index === months.length - 1,
        lessonsCompleted: lessons.length,
        homeworkSubmitted: submitted.length,
        homeworkReviewed: reviewed.length,
        // Средний балл в процентах от максимума задания: у разных работ он разный.
        avgHomeworkScore: average(
          reviewed.map((item) =>
            Math.round(((item.score ?? 0) / Math.max(1, item.homework.maxScore)) * 100),
          ),
        ),
        testsTaken: tests.length,
        avgTestScore: average(tests.map((item) => item.score ?? 0)),
        attended: attended.length,
        // Просроченные задания считаются на текущий момент и относятся к текущему месяцу.
        overdue: index === months.length - 1 ? overdueHomework : 0,
      }
    })

    const missed = Math.max(0, pastLessons - attendedPast)

    return {
      id: child.userId,
      name: `${child.firstName} ${child.lastName}`.trim(),
      firstName: child.firstName,
      email: child.email,
      avatarUrl: child.avatarUrl,
      gradeLevel: child.gradeLevel,
      schoolName: child.schoolName,
      relation: child.relation,
      isPrimary: child.isPrimary,
      verified: child.verified,
      academic: {
        overallProgress:
          activeCourses.length === 0
            ? 0
            : Math.round(activeCourses.reduce((sum, course) => sum + course.progress, 0) / activeCourses.length),
        completedLessons: completedTotal,
        totalLessons,
        activeCourses: activeCourses.length,
        courses,
        grades: submissions.map((item) => ({
          id: item.id,
          title: item.homework.title,
          course: item.homework.course.title,
          score: item.score ?? 0,
          maxScore: item.homework.maxScore,
          status: item.status,
          reviewedAt: item.reviewedAt,
          submittedAt: item.submittedAt,
        })),
        tests: attempts.map((item) => ({
          id: item.id,
          title: item.test.title,
          course: item.test.course.title,
          score: item.score ?? 0,
          passingScore: item.test.passingScore,
          passed: (item.score ?? 0) >= item.test.passingScore,
          submittedAt: item.submittedAt,
        })),
      },
      attendance: {
        total: pastLessons,
        attended: attendedPast,
        missed,
        rate: pastLessons === 0 ? 0 : Math.round((attendedPast / pastLessons) * 100),
        items: attendanceHistory.map((item) => ({
          id: item.id,
          title: item.schedule.title,
          course: item.schedule.course.title,
          startsAt: item.schedule.startsAt,
          joinedAt: item.joinedAt,
          leftAt: item.leftAt,
          minutes: Math.round(item.durationSeconds / 60),
        })),
      },
      reports,
      coins: {
        balance: coinBalance?.balance ?? 0,
        earned: coinEarned._sum.amount ?? 0,
        spent: Math.abs(coinSpent._sum.amount ?? 0),
        history: coinHistory.map((item) => ({
          id: item.id,
          amount: item.amount,
          reason: item.reason,
          sourceType: item.sourceType,
          createdAt: item.createdAt,
        })),
      },
    }
  }
}
