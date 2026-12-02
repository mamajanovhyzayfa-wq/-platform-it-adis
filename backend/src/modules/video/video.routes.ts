import { Router } from 'express'
import { z } from 'zod'
import type { RoleName } from '@prisma/client'
import { prisma } from '../../lib/prisma.js'
import { COIN_RULES, awardCoins } from '../../lib/coins.js'
import { AppError, conflict, forbidden, notFound, unauthorized } from '../../lib/errors.js'
import { requireAuth, requireRole } from '../../middleware/auth.js'
import { validate } from '../../middleware/validate.js'
import {
  buildJoinLink,
  createProviderRoom,
  deleteProviderRoom,
  isVideoConfigured,
  livedigitalConfig,
  recordDownloadUrl,
  requireLivedigitalConfig,
  startRoomRecording,
  stopRoomRecording,
  verifyWebhook,
  type WebhookEvent,
} from './livedigital.js'

export const videoRouter = Router()
export const videoWebhookRouter = Router()

/** Окно входа для ученика: 15 минут до начала и 15 минут после окончания. */
const JOIN_EARLY_MS = 15 * 60 * 1000
const JOIN_LATE_MS = 15 * 60 * 1000

type Auth = { userId: string; role: RoleName; email: string }

const scheduleIdSchema = z.object({ scheduleId: z.string().uuid() })
const recordingIdSchema = z.object({ recordingId: z.string().uuid() })

async function loadScheduleAccess(scheduleId: string, auth: Auth) {
  const schedule = await prisma.schedule.findUnique({
    where: { id: scheduleId },
    include: {
      course: {
        select: {
          id: true,
          title: true,
          teacherId: true,
          teacher: { select: { firstName: true, lastName: true } },
        },
      },
      room: true,
    },
  })
  if (!schedule) throw notFound('Занятие не найдено')
  if (auth.role === 'ADMIN') return schedule
  if (schedule.teacherId === auth.userId || schedule.course.teacherId === auth.userId) return schedule

  if (auth.role === 'STUDENT') {
    const enrollment = await prisma.courseEnrollment.findUnique({
      where: { courseId_studentId: { courseId: schedule.courseId, studentId: auth.userId } },
      select: { id: true },
    })
    if (enrollment) return schedule
  }

  throw forbidden('Нет доступа к этому занятию')
}

async function loadRoomAccess(roomId: string, auth: Auth) {
  const room = await prisma.videoRoom.findUnique({
    where: { id: roomId },
    include: { schedule: { include: { course: { select: { id: true, title: true, teacherId: true } } } } },
  })
  if (!room) throw notFound('Комната не найдена')

  if (auth.role === 'ADMIN') return room
  if (room.schedule.teacherId === auth.userId || room.schedule.course.teacherId === auth.userId) return room

  if (auth.role === 'STUDENT') {
    const enrollment = await prisma.courseEnrollment.findUnique({
      where: { courseId_studentId: { courseId: room.schedule.courseId, studentId: auth.userId } },
      select: { id: true },
    })
    if (enrollment) return room
  }

  throw forbidden('Нет доступа к этой комнате')
}

/**
 * Комната могла быть создана до перехода на LiveDigital: тогда создаём её
 * у провайдера по требованию и сохраняем идентификатор.
 */
async function ensureProviderRoomId(room: { id: string; roomName: string; providerRoomId: string | null }): Promise<string> {
  if (room.providerRoomId) return room.providerRoomId

  const providerRoom = await createProviderRoom(room.roomName)
  await prisma.videoRoom.update({
    where: { id: room.id },
    data: { providerRoomId: providerRoom.id, provider: 'livedigital' },
  })
  return providerRoom.id
}

/** Закрывает открытое присутствие и накапливает длительность. */
async function closeAttendance(scheduleId: string, userId: string) {
  const attendance = await prisma.attendance.findUnique({
    where: { scheduleId_userId: { scheduleId, userId } },
  })
  if (!attendance || attendance.leftAt) return

  const now = new Date()
  const seconds = Math.max(0, Math.round((now.getTime() - attendance.joinedAt.getTime()) / 1000))
  await prisma.attendance.update({
    where: { id: attendance.id },
    data: { leftAt: now, durationSeconds: attendance.durationSeconds + seconds },
  })
}

videoRouter.get('/status', requireAuth, (_req, res) => {
  const enabled = isVideoConfigured()
  res.json({ enabled, recording: enabled, provider: 'livedigital' })
})

/** Комната создаётся преподавателем; запись в БД появляется только после ответа провайдера. */
videoRouter.post('/rooms', requireAuth, requireRole('TEACHER', 'ADMIN'), validate(scheduleIdSchema), async (req, res) => {
  const auth = req.auth!
  const schedule = await loadScheduleAccess(req.body.scheduleId, auth)

  if (schedule.room) {
    res.json({ id: schedule.room.id, roomName: schedule.room.roomName, status: schedule.room.status })
    return
  }

  requireLivedigitalConfig()
  const roomName = `itadis-${schedule.id.slice(0, 8)}-${Date.now().toString(36)}`
  const providerRoom = await createProviderRoom(roomName)

  const room = await prisma.videoRoom.create({
    data: {
      scheduleId: schedule.id,
      roomName,
      providerRoomId: providerRoom.id,
      createdById: auth.userId,
      provider: 'livedigital',
    },
  })

  res.status(201).json({ id: room.id, roomName: room.roomName, status: room.status })
})

/**
 * Подключение: сервер проверяет доступ и окно времени, создаёт участника в
 * LiveDigital и возвращает одноразовую ссылку на комнату.
 */
videoRouter.post('/rooms/join', requireAuth, validate(scheduleIdSchema), async (req, res) => {
  const auth = req.auth!
  const schedule = await loadScheduleAccess(req.body.scheduleId, auth)
  const room = schedule.room

  if (!room) throw notFound('Комната ещё не создана преподавателем')
  if (room.status === 'ENDED') throw conflict('Занятие завершено')

  requireLivedigitalConfig()
  const providerRoomId = await ensureProviderRoomId(room)

  const isModerator = auth.role !== 'STUDENT'
  if (!isModerator) {
    if (Date.now() < schedule.startsAt.getTime() - JOIN_EARLY_MS) {
      throw conflict('Подключение откроется за 15 минут до начала занятия')
    }
    if (Date.now() > schedule.endsAt.getTime() + JOIN_LATE_MS) {
      throw conflict('Время подключения к этому занятию истекло')
    }
  }

  const user = await prisma.user.findUnique({
    where: { id: auth.userId },
    select: { firstName: true, lastName: true },
  })
  if (!user) throw unauthorized()

  if (room.status === 'CREATED') {
    await prisma.videoRoom.update({
      where: { id: room.id },
      data: { status: 'LIVE', startedAt: room.startedAt ?? new Date() },
    })
  }

  await prisma.$transaction(async (tx) => {
    await tx.attendance.upsert({
      where: { scheduleId_userId: { scheduleId: schedule.id, userId: auth.userId } },
      create: { scheduleId: schedule.id, userId: auth.userId, joinedAt: new Date() },
      update: { joinedAt: new Date(), leftAt: null },
    })

    // Ученик получает монеты за присутствие один раз за занятие, даже при переподключении.
    if (!isModerator) {
      await awardCoins(tx, {
        userId: auth.userId,
        amount: COIN_RULES.attendance,
        reason: `Посещение занятия: ${schedule.title}`,
        sourceType: 'ATTENDANCE',
        sourceId: schedule.id,
      })
    }
  })

  const { url, expiresAt } = await buildJoinLink({
    roomId: providerRoomId,
    userId: auth.userId,
    name: `${user.firstName} ${user.lastName}`,
    isModerator,
  })

  res.json({
    roomId: room.id,
    roomName: room.roomName,
    joinUrl: url,
    expiresAt,
    isModerator,
    schedule: {
      id: schedule.id,
      title: schedule.title,
      startsAt: schedule.startsAt,
      endsAt: schedule.endsAt,
    },
    course: { id: schedule.course.id, title: schedule.course.title },
    teacher: `${schedule.course.teacher.firstName} ${schedule.course.teacher.lastName}`,
  })
})

videoRouter.post('/rooms/:id/leave', requireAuth, async (req, res) => {
  const auth = req.auth!
  const room = await loadRoomAccess(String(req.params.id), auth)
  await closeAttendance(room.scheduleId, auth.userId)
  res.json({ ok: true })
})

/** Завершение занятия преподавателем: остановка записи, закрытие посещаемости, удаление комнаты. */
videoRouter.post('/rooms/:id/end', requireAuth, requireRole('TEACHER', 'ADMIN'), async (req, res) => {
  const auth = req.auth!
  const room = await loadRoomAccess(String(req.params.id), auth)
  if (room.status === 'ENDED') {
    res.json({ ok: true, alreadyEnded: true })
    return
  }

  const recordings = await prisma.videoRecording.findMany({
    where: { roomId: room.id, url: null },
    select: { id: true, providerRecordId: true },
  })
  if (room.providerRoomId) {
    for (const recording of recordings) {
      try {
        await stopRoomRecording(room.providerRoomId)
        await prisma.videoRecording.update({ where: { id: recording.id }, data: { status: 'STOPPING' } })
      } catch (error) {
        console.warn('[video] не удалось остановить запись', recording.providerRecordId, error)
      }
    }
  }

  const openAttendance = await prisma.attendance.findMany({
    where: { scheduleId: room.scheduleId, leftAt: null },
    select: { userId: true },
  })
  for (const item of openAttendance) {
    await closeAttendance(room.scheduleId, item.userId)
  }

  await prisma.videoRoom.update({ where: { id: room.id }, data: { status: 'ENDED', endedAt: new Date() } })
  await prisma.schedule.update({ where: { id: room.scheduleId }, data: { status: 'COMPLETED' } })

  if (room.providerRoomId) {
    try {
      await deleteProviderRoom(room.providerRoomId)
    } catch (error) {
      console.warn('[video] не удалось удалить комнату у провайдера', room.providerRoomId, error)
    }
  }

  res.json({ ok: true })
})

videoRouter.post('/rooms/:id/recording/start', requireAuth, requireRole('TEACHER', 'ADMIN'), async (req, res) => {
  const room = await loadRoomAccess(String(req.params.id), req.auth!)
  if (room.status === 'ENDED') throw conflict('Занятие завершено')
  const providerRoomId = await ensureProviderRoomId(room)

  const active = await prisma.videoRecording.findFirst({
    where: { roomId: room.id, url: null },
    select: { id: true },
  })
  if (active) throw conflict('Запись уже идёт')

  const providerRecordId = await startRoomRecording(providerRoomId)
  const recording = await prisma.videoRecording.create({
    data: {
      roomId: room.id,
      providerRecordId,
      startedById: req.auth!.userId,
      status: 'ACTIVE',
    },
  })

  res.status(201).json({ id: recording.id, status: recording.status, startedAt: recording.startedAt })
})

videoRouter.post('/rooms/:id/recording/stop', requireAuth, requireRole('TEACHER', 'ADMIN'), validate(recordingIdSchema), async (req, res) => {
  const room = await loadRoomAccess(String(req.params.id), req.auth!)
  const recording = await prisma.videoRecording.findFirst({
    where: { id: req.body.recordingId, roomId: room.id },
  })
  if (!recording) throw notFound('Запись не найдена')
  if (recording.url) throw conflict('Запись уже завершена')
  const providerRoomId = await ensureProviderRoomId(room)

  await stopRoomRecording(providerRoomId)
  const updated = await prisma.videoRecording.update({
    where: { id: recording.id },
    data: { status: 'STOPPING' },
  })

  res.json({ id: updated.id, status: updated.status })
})

videoRouter.get('/rooms/:id/attendance', requireAuth, requireRole('TEACHER', 'ADMIN'), async (req, res) => {
  const room = await loadRoomAccess(String(req.params.id), req.auth!)

  const items = await prisma.attendance.findMany({
    where: { scheduleId: room.scheduleId },
    include: { user: { select: { id: true, firstName: true, lastName: true, role: true } } },
    orderBy: { joinedAt: 'asc' },
  })

  res.json({
    items: items.map((item) => ({
      userId: item.userId,
      name: `${item.user.firstName} ${item.user.lastName}`,
      role: item.user.role,
      joinedAt: item.joinedAt,
      leftAt: item.leftAt,
      durationSeconds:
        item.durationSeconds + (item.leftAt ? 0 : Math.max(0, Math.round((Date.now() - item.joinedAt.getTime()) / 1000))),
    })),
  })
})

/** Записи видны только тем, у кого есть доступ к соответствующему занятию. */
videoRouter.get('/recordings', requireAuth, async (req, res) => {
  const auth = req.auth!

  const where =
    auth.role === 'ADMIN'
      ? {}
      : auth.role === 'TEACHER'
        ? { room: { schedule: { course: { teacherId: auth.userId } } } }
        : { room: { schedule: { course: { enrollments: { some: { studentId: auth.userId } } } } } }

  const items = await prisma.videoRecording.findMany({
    where,
    include: {
      room: {
        include: {
          schedule: { select: { id: true, title: true, startsAt: true, course: { select: { id: true, title: true } } } },
        },
      },
    },
    orderBy: { startedAt: 'desc' },
    take: 100,
  })

  const resolved = await Promise.all(
    items.map(async (item) => {
      // Ссылка LiveDigital живёт 24 часа, поэтому берём её при каждом запросе.
      const url =
        item.status === 'COMPLETED' && item.room.providerRoomId
          ? (await recordDownloadUrl(item.room.providerRoomId, item.providerRecordId)) ?? item.url
          : item.url

      return {
        id: item.id,
        status: item.status,
        url,
        startedAt: item.startedAt,
        endedAt: item.endedAt,
        schedule: {
          id: item.room.schedule.id,
          title: item.room.schedule.title,
          startsAt: item.room.schedule.startsAt,
          course: item.room.schedule.course,
        },
      }
    }),
  )

  res.json({ items: resolved })
})

/** События LiveDigital: звонок и облачная запись фиксируются на сервере. */
async function handleWebhook(event: WebhookEvent): Promise<void> {
  const providerRoomId = event.roomId
  if (!providerRoomId) return

  const room = await prisma.videoRoom.findUnique({
    where: { providerRoomId },
    select: { id: true, scheduleId: true, status: true, createdById: true },
  })
  if (!room) return

  if (event.eventName === 'call_started') {
    if (room.status !== 'LIVE') {
      await prisma.videoRoom.update({
        where: { id: room.id },
        data: { status: 'LIVE', startedAt: new Date() },
      })
    }
    return
  }

  if (event.eventName === 'call_finished') {
    const openAttendance = await prisma.attendance.findMany({
      where: { scheduleId: room.scheduleId, leftAt: null },
      select: { userId: true },
    })
    for (const item of openAttendance) {
      await closeAttendance(room.scheduleId, item.userId)
    }
    await prisma.videoRoom.update({ where: { id: room.id }, data: { status: 'ENDED', endedAt: new Date() } })
    await prisma.schedule.update({ where: { id: room.scheduleId }, data: { status: 'COMPLETED' } })
    return
  }

  if (!event.recordId) return

  if (event.eventName === 'record_started') {
    // Запись могли запустить и из интерфейса LiveDigital — тогда строки ещё нет.
    const existing = await prisma.videoRecording.findUnique({ where: { providerRecordId: event.recordId } })
    if (!existing) {
      await prisma.videoRecording.create({
        data: {
          roomId: room.id,
          providerRecordId: event.recordId,
          startedById: room.createdById,
          status: 'ACTIVE',
        },
      })
    }
    return
  }

  const statusByEvent: Record<string, string> = {
    record_finished: 'COMPLETED',
    record_aborted: 'ABORTED',
    record_failed: 'FAILED',
  }
  const status = statusByEvent[event.eventName]
  if (!status) return

  const recording = await prisma.videoRecording.findUnique({ where: { providerRecordId: event.recordId } })
  if (!recording) return

  await prisma.videoRecording.update({
    where: { id: recording.id },
    data: {
      status,
      ...(status === 'COMPLETED' ? { endedAt: new Date() } : {}),
    },
  })
}

videoWebhookRouter.post('/livedigital', async (req, res) => {
  const config = livedigitalConfig()
  if (!config) {
    res.status(503).json({ error: { code: 'VIDEO_NOT_CONFIGURED', message: 'Видеозанятия не настроены' } })
    return
  }
  if (!config.webhookSecret) {
    res.status(503).json({
      error: { code: 'WEBHOOK_NOT_CONFIGURED', message: 'Не задан LIVEDIGITAL_WEBHOOK_SECRET' },
    })
    return
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body ?? {}))
  let payload: unknown
  try {
    payload = JSON.parse(rawBody.toString('utf8'))
  } catch {
    res.status(400).json({ error: { code: 'INVALID_WEBHOOK', message: 'Тело вебхука не является JSON' } })
    return
  }

  let event: WebhookEvent
  try {
    event = verifyWebhook(payload, config.webhookSecret)
  } catch (error) {
    const status = error instanceof AppError ? error.status : 400
    res.status(status).json({
      error: { code: 'INVALID_WEBHOOK', message: error instanceof Error ? error.message : 'Некорректный вебхук' },
    })
    return
  }

  try {
    await handleWebhook(event)
    res.json({ ok: true })
  } catch (error) {
    console.error('[video] ошибка обработки вебхука', error)
    res.status(500).json({ error: { code: 'WEBHOOK_FAILED', message: 'Не удалось обработать событие' } })
  }
})
