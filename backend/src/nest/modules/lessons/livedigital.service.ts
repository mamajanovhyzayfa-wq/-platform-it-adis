import { Inject, Injectable } from '@nestjs/common'
import type { RoleName } from '@prisma/client'
import { forbidden, notFound } from '../../../lib/errors.js'
import {
  buildJoinLink,
  createProviderRoom,
  requireLivedigitalConfig,
  startRoomRecording,
  stopRoomRecording,
} from '../../../modules/video/livedigital.js'
import { PrismaService } from '../../prisma/prisma.service.js'

/**
 * Конференции уроков в LiveDigital. Вся работа с провайдером идёт через адаптер
 * modules/video/livedigital.ts; здесь только правила доступа и состояние урока.
 * Персональный токен провайдера (LIVEDIGITAL_PERSONAL_TOKEN) остаётся на сервере.
 */
@Injectable()
export class LiveDigitalService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Создаёт комнату LiveDigital для урока (один раз) и сохраняет её ID в уроке. */
  async createRoom(lessonId: string, userId: string, role: RoleName): Promise<{ liveDigitalRoomId: string }> {
    const lesson = await this.loadManagedLesson(lessonId, userId, role)
    requireLivedigitalConfig()

    if (lesson.liveDigitalRoomId) return { liveDigitalRoomId: lesson.liveDigitalRoomId }

    const room = await createProviderRoom(`Урок: ${lesson.title}`.slice(0, 200))
    await this.prisma.client.lesson.update({
      where: { id: lesson.id },
      data: { liveDigitalRoomId: room.id },
    })
    return { liveDigitalRoomId: room.id }
  }

  /** Преподаватель запускает или завершает конференцию урока: ученики входят только при активной. */
  async setActive(lessonId: string, userId: string, role: RoleName, active: boolean): Promise<{ isConferenceActive: boolean }> {
    const lesson = await this.loadManagedLesson(lessonId, userId, role)
    if (!lesson.liveDigitalRoomId) throw notFound('Конференция для этого урока ещё не создана')
    await this.prisma.client.lesson.update({ where: { id: lesson.id }, data: { isConferenceActive: active } })
    return { isConferenceActive: active }
  }

  /** Преподаватель запускает запись конференции урока. */
  async startRecording(lessonId: string, userId: string, role: RoleName): Promise<{ recordId: string }> {
    const lesson = await this.loadManagedLesson(lessonId, userId, role)
    if (!lesson.liveDigitalRoomId) throw notFound('Конференция для этого урока ещё не создана')
    const recordId = await startRoomRecording(lesson.liveDigitalRoomId)
    return { recordId }
  }

  /** Преподаватель останавливает запись конференции урока. */
  async stopRecording(lessonId: string, userId: string, role: RoleName): Promise<{ stopped: true }> {
    const lesson = await this.loadManagedLesson(lessonId, userId, role)
    if (!lesson.liveDigitalRoomId) throw notFound('Конференция для этого урока ещё не создана')
    await stopRoomRecording(lesson.liveDigitalRoomId)
    return { stopped: true }
  }

  /**
   * Выпускает одноразовую ссылку на комнату для пользователя.
   * Преподаватель и администратор входят модератором, ученик — участником (viewer).
   * Ученик может войти только в опубликованный урок своего курса, и только тогда,
   * когда преподаватель уже запустил конференцию.
   */
  async getJoinToken(
    lessonId: string,
    userId: string,
    role: RoleName,
  ): Promise<{ url: string; expiresAt: Date; isModerator: boolean }> {
    const lesson = await this.prisma.client.lesson.findUnique({
      where: { id: lessonId },
      select: {
        id: true,
        title: true,
        publishedAt: true,
        liveDigitalRoomId: true,
        isConferenceActive: true,
        module: { select: { course: { select: { id: true, teacherId: true } } } },
      },
    })
    if (!lesson) throw notFound('Урок не найден')

    const course = lesson.module.course
    const isModerator = role === 'TEACHER' || role === 'ADMIN'

    if (role === 'TEACHER') {
      if (course.teacherId !== userId) throw forbidden('Урок принадлежит другому курсу')
    } else if (role === 'STUDENT') {
      if (!lesson.publishedAt) throw notFound('Урок не найден')
      const enrollment = await this.prisma.client.courseEnrollment.findUnique({
        where: { courseId_studentId: { courseId: course.id, studentId: userId } },
        select: { id: true },
      })
      if (!enrollment) throw notFound('Урок не найден')
    } else if (role !== 'ADMIN') {
      throw forbidden('Раздел недоступен для этой роли')
    }

    if (!lesson.liveDigitalRoomId) throw notFound('Конференция для этого урока ещё не создана')
    if (!isModerator && !lesson.isConferenceActive) {
      throw forbidden('Конференция ещё не началась')
    }

    const user = await this.prisma.client.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true },
    })
    const name = user ? `${user.firstName} ${user.lastName}`.trim() : 'Участник'

    const link = await buildJoinLink({
      roomId: lesson.liveDigitalRoomId,
      userId,
      name,
      isModerator,
    })
    return { ...link, isModerator }
  }

  /** Загружает урок и проверяет, что преподаватель (или админ) может им управлять. */
  private async loadManagedLesson(lessonId: string, userId: string, role: RoleName) {
    const lesson = await this.prisma.client.lesson.findUnique({
      where: { id: lessonId },
      select: {
        id: true,
        title: true,
        liveDigitalRoomId: true,
        module: { select: { course: { select: { teacherId: true } } } },
      },
    })
    if (!lesson) throw notFound('Урок не найден')
    if (role === 'TEACHER' && lesson.module.course.teacherId !== userId) {
      throw forbidden('Урок принадлежит другому курсу')
    }
    if (role !== 'TEACHER' && role !== 'ADMIN') throw forbidden('Раздел недоступен для этой роли')
    return lesson
  }
}
