import { Inject, Injectable } from '@nestjs/common'
import type { RoleName } from '@prisma/client'
import { z } from 'zod'
import { badRequest, forbidden, notFound } from '../../../lib/errors.js'
import { PrismaService } from '../../prisma/prisma.service.js'
import { evaluateAchievements } from '../../../modules/achievements/evaluate.js'
import { COIN_RULES, awardCoins } from '../../../lib/coins.js'
import { recomputeStudentProgress } from '../../../lib/progress.js'
import { isLivedigitalUrl, isVideoConfigured } from '../../../modules/video/livedigital.js'
import { LiveDigitalService } from './livedigital.service.js'

/** MIME по расширению: плеер получает его вместе с адресом потока. */
function videoMimeType(url: string): string | null {
  const path = (url.split('?')[0] ?? url).toLowerCase()
  if (path.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl'
  if (path.endsWith('.webm')) return 'video/webm'
  if (path.endsWith('.ogg') || path.endsWith('.ogv')) return 'video/ogg'
  if (path.endsWith('.mov')) return 'video/quicktime'
  if (path.endsWith('.mp4') || path.endsWith('.m4v')) return 'video/mp4'
  return null
}

export const lessonProgressSchema = z.object({
  positionSeconds: z.number().int().min(0).max(86400),
})

export const lessonCreateSchema = z.object({
  moduleId: z.string().uuid(),
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(2000).optional(),
  content: z.string().max(50000).optional(),
  durationMinutes: z.number().int().min(0).max(600).default(0),
  position: z.number().int().min(0).max(999).optional(),
  published: z.boolean().default(false),
  createConference: z.boolean().default(false),
})

export const lessonUpdateSchema = lessonCreateSchema.omit({ moduleId: true }).partial()

export type LessonCreateInput = z.infer<typeof lessonCreateSchema>
export type LessonUpdateInput = z.infer<typeof lessonUpdateSchema>

/**
 * Уроки: содержимое, материалы, прогресс просмотра и завершение.
 *
 * Доступ проверяется здесь, а не на клиенте: ученик открывает только опубликованный
 * урок курса, на который записан; преподаватель — только уроки своих курсов.
 */
@Injectable()
export class LessonsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(LiveDigitalService) private readonly conference: LiveDigitalService,
  ) {}

  async detail(lessonId: string, userId: string, role: RoleName) {
    const lesson = await this.prisma.client.lesson.findUnique({
      where: { id: lessonId },
      include: {
        module: {
          include: {
            course: { select: { id: true, title: true, teacherId: true } },
          },
        },
        materials: { orderBy: { createdAt: 'asc' } },
      },
    })

    if (!lesson) throw notFound('Урок не найден')
    await this.assertAccess(lesson.id, lesson.publishedAt, lesson.module.course, userId, role)

    const [progress, siblings, totalLessons, completedLessons] = await Promise.all([
      this.prisma.client.lessonProgress.findUnique({
        where: { lessonId_studentId: { lessonId: lesson.id, studentId: userId } },
      }),
      this.prisma.client.lesson.findMany({
        where: {
          module: { courseId: lesson.module.course.id },
          ...(role === 'STUDENT' ? { publishedAt: { not: null } } : {}),
        },
        orderBy: [{ module: { position: 'asc' } }, { position: 'asc' }],
        select: { id: true, title: true, moduleId: true },
      }),
      this.prisma.client.lesson.count({
        where: { module: { courseId: lesson.module.course.id }, publishedAt: { not: null } },
      }),
      this.prisma.client.lessonProgress.count({
        where: {
          studentId: userId,
          status: 'COMPLETED',
          lesson: { module: { courseId: lesson.module.course.id } },
        },
      }),
    ])

    const index = siblings.findIndex((item) => item.id === lesson.id)
    const prevLesson = index > 0 ? siblings[index - 1] : undefined
    const nextLesson = index >= 0 ? siblings[index + 1] : undefined

    return {
      id: lesson.id,
      title: lesson.title,
      description: lesson.description,
      content: lesson.content,
      videoUrl: lesson.videoUrl,
      durationMinutes: lesson.durationMinutes,
      publishedAt: lesson.publishedAt,
      liveDigitalRoomId: role === 'STUDENT' ? null : lesson.liveDigitalRoomId,
      isConferenceActive: lesson.isConferenceActive,
      materials: lesson.materials.map((material) => ({
        id: material.id,
        type: material.type,
        title: material.title,
        url: material.url,
        mimeType: material.mimeType,
        sizeBytes: material.sizeBytes,
      })),
      course: {
        id: lesson.module.course.id,
        title: lesson.module.course.title,
        progress: totalLessons === 0 ? 0 : Math.round((completedLessons / totalLessons) * 100),
        lessonsCount: totalLessons,
        completedLessons,
      },
      module: { id: lesson.module.id, title: lesson.module.title },
      progress: progress
        ? {
            status: progress.status,
            lastPositionSeconds: progress.lastPositionSeconds,
            watchedSeconds: progress.watchedSeconds,
            completedAt: progress.completedAt,
          }
        : null,
      prevLesson: prevLesson ? { id: prevLesson.id, title: prevLesson.title } : null,
      nextLesson: nextLesson ? { id: nextLesson.id, title: nextLesson.title } : null,
    }
  }

  /**
   * Источник видео для плеера урока.
   *
   * Интерфейс не читает `videoUrl` из карточки урока напрямую, а спрашивает этот
   * метод: провайдер воспроизведения можно заменить без правок страницы урока.
   * Обычные файлы отдаются как `html5`. Ссылки LiveDigital идут отдельной веткой:
   * персональный токен провайдера на клиент не попадает, а без ключей возвращается
   * честный `not_configured` вместо битого плеера.
   */
  async playback(lessonId: string, userId: string, role: RoleName) {
    const lesson = await this.prisma.client.lesson.findUnique({
      where: { id: lessonId },
      select: {
        id: true,
        videoUrl: true,
        publishedAt: true,
        module: { select: { course: { select: { id: true, title: true, teacherId: true } } } },
      },
    })
    if (!lesson) throw notFound('Урок не найден')
    await this.assertAccess(lesson.id, lesson.publishedAt, lesson.module.course, userId, role)

    const configured = isVideoConfigured()

    if (!lesson.videoUrl) {
      return {
        provider: 'none' as const,
        url: null,
        mimeType: null,
        expiresAt: null,
        configured,
        status: 'empty' as const,
        message: 'К этому уроку видео не прикреплено.',
      }
    }

    if (isLivedigitalUrl(lesson.videoUrl)) {
      return {
        provider: 'livedigital' as const,
        url: configured ? lesson.videoUrl : null,
        mimeType: videoMimeType(lesson.videoUrl),
        expiresAt: null,
        configured,
        status: configured ? ('ready' as const) : ('not_configured' as const),
        message: configured
          ? 'Запись LiveDigital: адрес получен от провайдера, персональный токен на клиент не передаётся.'
          : 'LiveDigital не настроен: задайте LIVEDIGITAL_PERSONAL_TOKEN и LIVEDIGITAL_SPACE_ID на сервере.',
      }
    }

    return {
      provider: 'html5' as const,
      url: lesson.videoUrl,
      mimeType: videoMimeType(lesson.videoUrl),
      expiresAt: null,
      configured: true,
      status: 'ready' as const,
      message: null,
    }
  }

  /** Сохранение позиции плеера. Завершённый урок не переводится обратно в «в процессе». */
  async saveProgress(lessonId: string, userId: string, role: RoleName, positionSeconds: number) {
    if (role !== 'STUDENT') throw forbidden('Прогресс сохраняют только ученики')

    const lesson = await this.prisma.client.lesson.findUnique({
      where: { id: lessonId },
      include: { module: { include: { course: { select: { id: true, title: true, teacherId: true } } } } },
    })
    if (!lesson) throw notFound('Урок не найден')
    await this.assertAccess(lesson.id, lesson.publishedAt, lesson.module.course, userId, role)

    const existing = await this.prisma.client.lessonProgress.findUnique({
      where: { lessonId_studentId: { lessonId, studentId: userId } },
    })
    if (existing?.status === 'COMPLETED') {
      return { status: existing.status, lastPositionSeconds: existing.lastPositionSeconds }
    }

    const saved = await this.prisma.client.lessonProgress.upsert({
      where: { lessonId_studentId: { lessonId, studentId: userId } },
      create: {
        lessonId,
        studentId: userId,
        status: 'IN_PROGRESS',
        watchedSeconds: positionSeconds,
        lastPositionSeconds: positionSeconds,
      },
      update: {
        status: 'IN_PROGRESS',
        lastPositionSeconds: positionSeconds,
        watchedSeconds: positionSeconds,
      },
      select: { status: true, lastPositionSeconds: true },
    })

    return saved
  }

  /**
   * Завершение урока: прогресс курса, начисление IT Coins и достижения.
   *
   * Всё, что меняет баланс, выполняется в одной транзакции: отметка урока,
   * пересчёт прогресса, запись StudentProgress и начисление монет. Уникальный
   * ключ [userId, sourceType, sourceId] не даёт начислить награду за урок дважды,
   * поэтому повторная кнопка «Завершить урок» баланс не увеличивает.
   */
  async complete(lessonId: string, userId: string, role: RoleName) {
    if (role !== 'STUDENT') throw forbidden('Завершать уроки могут только ученики')

    const lesson = await this.prisma.client.lesson.findUnique({
      where: { id: lessonId },
      include: { module: { include: { course: { select: { id: true, title: true, teacherId: true } } } } },
    })
    if (!lesson) throw notFound('Урок не найден')
    await this.assertAccess(lesson.id, lesson.publishedAt, lesson.module.course, userId, role)

    const courseId = lesson.module.course.id

    const result = await this.prisma.client.$transaction(async (tx) => {
      await tx.lessonProgress.upsert({
        where: { lessonId_studentId: { lessonId, studentId: userId } },
        create: { lessonId, studentId: userId, status: 'COMPLETED', completedAt: new Date() },
        update: { status: 'COMPLETED', completedAt: new Date() },
      })

      const snapshot = await recomputeStudentProgress(tx, courseId, userId, { lastLessonId: lesson.id })

      const award = await awardCoins(tx, {
        userId,
        amount: COIN_RULES.lesson,
        reason: `Завершён урок «${lesson.title}»`,
        sourceType: 'LESSON',
        sourceId: lesson.id,
      })

      return { ...snapshot, award }
    })

    const awarded = await evaluateAchievements(userId).catch((error) => {
      console.warn('[achievements]', error)
      return []
    })

    return {
      progress: result.progress,
      totalLessons: result.totalLessons,
      completedLessons: result.completedLessons,
      lessonCompleted: true,
      awarded,
      coins: {
        awarded: result.award.awarded,
        amount: result.award.awarded ? COIN_RULES.lesson : 0,
        balance: result.award.balance,
      },
    }
  }

  /** Создание урока преподавателем своего курса или администратором. */
  async create(input: LessonCreateInput, userId: string, role: RoleName) {
    const module = await this.prisma.client.module.findUnique({
      where: { id: input.moduleId },
      include: { course: { select: { teacherId: true } } },
    })
    if (!module) throw notFound('Модуль не найден')
    if (role === 'TEACHER' && module.course.teacherId !== userId) {
      throw forbidden('Модуль принадлежит другому курсу')
    }

    const position =
      input.position ??
      ((await this.prisma.client.lesson.aggregate({ where: { moduleId: module.id }, _max: { position: true } }))._max
        .position ?? -1) + 1

    const created = await this.prisma.client.lesson.create({
      data: {
        moduleId: module.id,
        title: input.title,
        description: input.description,
        content: input.content,
        durationMinutes: input.durationMinutes,
        position,
        publishedAt: input.published ? new Date() : null,
        createConference: input.createConference,
      },
    })

    // Урок, сразу опубликованный с галочкой, сразу получает комнату.
    if (created.publishedAt && created.createConference) {
      await this.conference.createRoom(created.id, userId, role)
      return this.prisma.client.lesson.findUniqueOrThrow({ where: { id: created.id } })
    }
    return created
  }

  /** Изменение урока и управление публикацией. */
  async update(lessonId: string, input: LessonUpdateInput, userId: string, role: RoleName) {
    const lesson = await this.prisma.client.lesson.findUnique({
      where: { id: lessonId },
      include: { module: { include: { course: { select: { teacherId: true } } } } },
    })
    if (!lesson) throw notFound('Урок не найден')
    if (role === 'TEACHER' && lesson.module.course.teacherId !== userId) {
      throw forbidden('Урок принадлежит другому курсу')
    }

    const { published, ...fields } = input
    const updated = await this.prisma.client.lesson.update({
      where: { id: lesson.id },
      data: {
        ...fields,
        publishedAt: published === undefined ? undefined : published ? lesson.publishedAt ?? new Date() : null,
      },
    })

    // При первой публикации урока с галочкой создаём комнату LiveDigital (один раз).
    if (published && !lesson.publishedAt && updated.createConference && !updated.liveDigitalRoomId) {
      await this.conference.createRoom(lesson.id, userId, role)
      return this.prisma.client.lesson.findUniqueOrThrow({ where: { id: lesson.id } })
    }
    return updated
  }

  /** Удаление возможно только для черновика: опубликованный урок сначала снимается с публикации. */
  async remove(lessonId: string, userId: string, role: RoleName): Promise<void> {
    const lesson = await this.prisma.client.lesson.findUnique({
      where: { id: lessonId },
      include: { module: { include: { course: { select: { teacherId: true } } } } },
    })
    if (!lesson) throw notFound('Урок не найден')
    if (role === 'TEACHER' && lesson.module.course.teacherId !== userId) {
      throw forbidden('Урок принадлежит другому курсу')
    }
    if (lesson.publishedAt) throw badRequest('Опубликованный урок нельзя удалить, сначала снимите с публикации')

    await this.prisma.client.lesson.delete({ where: { id: lesson.id } })
  }

  private async assertAccess(
    lessonId: string,
    publishedAt: Date | null,
    course: { id: string; teacherId: string },
    userId: string,
    role: RoleName,
  ): Promise<void> {
    if (role === 'STUDENT') {
      if (!publishedAt) throw notFound('Урок не найден')
      const enrollment = await this.prisma.client.courseEnrollment.findUnique({
        where: { courseId_studentId: { courseId: course.id, studentId: userId } },
        select: { id: true },
      })
      if (!enrollment) throw notFound('Урок не найден')
    }

    if (role === 'TEACHER' && course.teacherId !== userId) {
      throw forbidden('Урок принадлежит другому курсу')
    }

    if (role !== 'STUDENT' && role !== 'TEACHER' && role !== 'ADMIN') {
      throw forbidden('Раздел недоступен для этой роли')
    }

    void lessonId
  }
}
