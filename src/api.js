/**
 * Клиент публичного API для лендинга.
 *
 * Базовый адрес берётся из VITE_API_URL (например, https://api.itadis.kg/api);
 * по умолчанию — тот же origin, /api. Запросы идут с таймаутом, чтобы форма
 * не висела вечно, и без куки: лендингу сессия не нужна.
 */

const BASE = (import.meta.env.VITE_API_URL ?? '/api').replace(/\/+$/, '')

const TIMEOUT_MS = 15000

const AUDIENCE_BY_LABEL = {
  Ученик: 'STUDENT',
  Родитель: 'PARENT',
  Партнёр: 'PARTNER',
}

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/** «Ученик» → STUDENT; неизвестная подпись не должна ломать запрос. */
export function audienceFromLabel(label) {
  return AUDIENCE_BY_LABEL[label] ?? 'STUDENT'
}

function parseJson(text) {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

async function request(path, { method = 'GET', body, timeout = TIMEOUT_MS } = {}) {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeout)

  try {
    const response = await fetch(`${BASE}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'omit',
      signal: controller.signal,
    })

    const text = await response.text()
    const data = text ? parseJson(text) : null

    if (!response.ok) {
      const message =
        data?.error?.message ??
        (response.status === 429
          ? 'Слишком много заявок с этого адреса. Попробуйте позже.'
          : 'Сервер не принял заявку. Попробуйте ещё раз.')
      throw new ApiError(message, response.status)
    }

    return data
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error?.name === 'AbortError') {
      throw new ApiError('Сервер не ответил за 15 секунд. Проверьте соединение и попробуйте снова.')
    }
    throw new ApiError('Не удалось связаться с сервером. Проверьте соединение и попробуйте снова.')
  } finally {
    window.clearTimeout(timer)
  }
}

/** Заявка на обучение: POST /leads (публичный маршрут с лимитом 5 за 10 минут). */
export function submitLead({ name, phone, email, audience, message }) {
  return request('/leads', {
    method: 'POST',
    body: {
      name: name.trim(),
      phone: phone.trim(),
      email: email.trim(),
      audience: audienceFromLabel(audience),
      message: message?.trim() ? message.trim() : undefined,
      consent: true,
    },
  })
}
