import crypto from 'node:crypto'
import { env } from '../../config/env.js'
import { AppError } from '../../lib/errors.js'

/**
 * Адаптер видеопровайдера LiveDigital (Moodhood API).
 * Все обращения к провайдеру изолированы в этом файле: маршруты и мобильное
 * приложение работают только со ссылкой на комнату и её идентификатором.
 */
export type LivedigitalConfig = {
  apiUrl: string
  personalToken: string
  spaceId: string
  webhookSecret?: string
}

const REQUEST_TIMEOUT_MS = 10_000

/** Конфигурация провайдера или null, если видеозанятия не настроены. */
export function livedigitalConfig(): LivedigitalConfig | null {
  if (!env.LIVEDIGITAL_PERSONAL_TOKEN || !env.LIVEDIGITAL_SPACE_ID) return null
  return {
    apiUrl: env.LIVEDIGITAL_API_URL.replace(/\/$/, ''),
    personalToken: env.LIVEDIGITAL_PERSONAL_TOKEN,
    spaceId: env.LIVEDIGITAL_SPACE_ID,
    webhookSecret: env.LIVEDIGITAL_WEBHOOK_SECRET,
  }
}

export function isVideoConfigured(): boolean {
  return livedigitalConfig() !== null
}

export function requireLivedigitalConfig(): LivedigitalConfig {
  const config = livedigitalConfig()
  if (!config) {
    throw new AppError(
      503,
      'VIDEO_NOT_CONFIGURED',
      'Видеозанятия не настроены: задайте LIVEDIGITAL_PERSONAL_TOKEN и LIVEDIGITAL_SPACE_ID на сервере',
    )
  }
  return config
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  body?: Record<string, unknown>
  /** Ответ в виде обычного текста (например, ссылка на скачивание записи). */
  text?: boolean
  /** Коды, которые считаются штатным ответом (повторный старт записи и т.п.). */
  allowStatuses?: number[]
}

async function apiRequest<T>(
  config: LivedigitalConfig,
  path: string,
  options: RequestOptions = {},
): Promise<T | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    const response = await fetch(`${config.apiUrl}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${config.personalToken}`,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    })

    if (!response.ok) {
      if (options.allowStatuses?.includes(response.status)) return null
      const text = (await response.text()).slice(0, 200)
      throw new AppError(502, 'VIDEO_PROVIDER_ERROR', `LiveDigital вернул ошибку ${response.status}: ${text}`)
    }

    if (options.text) return (await response.text()) as T
    return (await response.json()) as T
  } catch (error) {
    if (error instanceof AppError) throw error
    throw new AppError(502, 'VIDEO_PROVIDER_ERROR', 'Не удалось связаться с LiveDigital')
  } finally {
    clearTimeout(timer)
  }
}

/** Комната создаётся в пространстве (space) на стороне провайдера. */
export async function createProviderRoom(name: string): Promise<{ id: string; alias?: string }> {
  const config = requireLivedigitalConfig()
  const room = await apiRequest<{ id?: string; alias?: string }>(config, `/spaces/${config.spaceId}/rooms`, {
    method: 'POST',
    body: { name, isPublic: false, isRecordAllowed: true, isChatAllowed: true },
  })
  if (!room?.id) {
    throw new AppError(502, 'VIDEO_PROVIDER_ERROR', 'LiveDigital не вернул идентификатор комнаты')
  }
  return { id: room.id, ...(room.alias ? { alias: room.alias } : {}) }
}

export async function deleteProviderRoom(roomId: string): Promise<void> {
  const config = livedigitalConfig()
  if (!config) return
  await apiRequest(config, `/spaces/${config.spaceId}/rooms/${roomId}`, {
    method: 'DELETE',
    allowStatuses: [404],
  })
}

export type JoinLinkOptions = {
  roomId: string
  userId: string
  name: string
  isModerator: boolean
  ttlSeconds?: number
}

/**
 * Одноразовая ссылка на комнату: выпускается сервером под конкретного
 * пользователя и роль. Персональный токен провайдера в приложение не попадает.
 */
export async function buildJoinLink(options: JoinLinkOptions): Promise<{ url: string; expiresAt: Date }> {
  const config = requireLivedigitalConfig()
  const ttlSeconds = Math.max(60, Math.min(options.ttlSeconds ?? 6 * 60 * 60, 24 * 60 * 60))

  const access = await apiRequest<{ url?: string }>(
    config,
    `/spaces/${config.spaceId}/rooms/${options.roomId}/generate-access`,
    {
      method: 'POST',
      body: {
        username: options.name,
        role: options.isModerator ? 'moderator' : 'user',
        externalUserId: options.userId,
        ttl: ttlSeconds,
      },
    },
  )

  if (!access?.url) {
    throw new AppError(502, 'VIDEO_PROVIDER_ERROR', 'LiveDigital не вернул ссылку для входа в комнату')
  }

  return { url: access.url, expiresAt: new Date(Date.now() + ttlSeconds * 1000) }
}

/** Облачная запись включается на стороне провайдера; возвращается её идентификатор. */
export async function startRoomRecording(roomId: string): Promise<string> {
  const config = requireLivedigitalConfig()
  await apiRequest(config, `/spaces/${config.spaceId}/rooms/${roomId}/records/start`, {
    method: 'POST',
    allowStatuses: [409],
  })

  const record = await apiRequest<{ id?: string }>(config, `/spaces/${config.spaceId}/rooms/${roomId}/records/current`)
  if (!record?.id) {
    throw new AppError(502, 'VIDEO_PROVIDER_ERROR', 'LiveDigital не вернул идентификатор записи')
  }
  return record.id
}

export async function stopRoomRecording(roomId: string): Promise<void> {
  const config = requireLivedigitalConfig()
  await apiRequest(config, `/spaces/${config.spaceId}/rooms/${roomId}/records/stop`, {
    method: 'POST',
    allowStatuses: [404, 409],
  })
}

/** Ссылка на скачивание записи живёт 24 часа, поэтому запрашивается по требованию. */
export async function recordDownloadUrl(roomId: string, recordId: string): Promise<string | null> {
  const config = livedigitalConfig()
  if (!config) return null
  try {
    const response = await apiRequest<unknown>(
      config,
      `/spaces/${config.spaceId}/rooms/${roomId}/records/download/${recordId}`,
      { text: true, allowStatuses: [404] },
    )
    if (typeof response !== 'string') return null
    const value = response.trim()
    if (!value) return null
    if (value.startsWith('{')) {
      const parsed = JSON.parse(value) as { url?: string }
      return parsed.url ?? null
    }
    return value.startsWith('http') ? value : null
  } catch {
    return null
  }
}

export type WebhookEvent = {
  eventName: string
  roomId?: string
  spaceId?: string
  recordId?: string
}

/**
 * LiveDigital подписывает тело вебхука HMAC-SHA256 с секретом пространства.
 * Сравниваем подписи побайтно, чтобы события нельзя было подделать.
 */
export function verifyWebhook(payload: unknown, secret: string): WebhookEvent {
  if (!payload || typeof payload !== 'object') {
    throw new AppError(400, 'INVALID_WEBHOOK', 'Тело вебхука не является объектом')
  }

  const { signature, body } = payload as { signature?: unknown; body?: unknown }
  if (typeof signature !== 'string' || !body || typeof body !== 'object') {
    throw new AppError(400, 'INVALID_WEBHOOK', 'В вебхуке нет подписи или тела события')
  }

  const expected = crypto.createHmac('sha256', secret).update(JSON.stringify(body), 'utf8').digest('hex')
  const actualBuffer = Buffer.from(signature)
  const expectedBuffer = Buffer.from(expected)
  if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) {
    throw new AppError(401, 'INVALID_WEBHOOK', 'Подпись вебхука недействительна')
  }

  const event = body as Partial<WebhookEvent>
  if (typeof event.eventName !== 'string') {
    throw new AppError(400, 'INVALID_WEBHOOK', 'В вебхуке нет названия события')
  }

  return event as WebhookEvent
}
