/**
 * Клиент публичного API для лендинга.
 *
 * Базовый адрес берётся из VITE_API_URL (например, https://api.itadis.kg/api);
 * по умолчанию — тот же origin, /api. Запросы идут с таймаутом, чтобы форма
 * не висела вечно. Куки не используются: сессия лендинга — Bearer-токены,
 * которые клиент передаёт явно.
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

async function request(
  path,
  {
    method = 'GET',
    body,
    token,
    timeout = TIMEOUT_MS,
    fallback = 'Сервер не принял запрос. Попробуйте ещё раз.',
    rateLimit = 'Слишком много запросов с этого адреса. Подождите и попробуйте снова.',
  } = {},
) {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeout)

  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`

  try {
    const response = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    })

    const text = await response.text()
    const data = text ? parseJson(text) : null

    if (!response.ok) {
      const message = data?.error?.message ?? (response.status === 429 ? rateLimit : fallback)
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
    fallback: 'Сервер не принял заявку. Попробуйте ещё раз.',
    rateLimit: 'Слишком много заявок с этого адреса. Попробуйте позже.',
  })
}

/** Заявка на оплату тарифа: POST /payments (лимит 5 за 10 минут). */
export function submitPayment({ plan, name, phone, email, comment }) {
  return request('/payments', {
    method: 'POST',
    body: {
      plan,
      name: name.trim(),
      phone: phone.trim(),
      email: email.trim(),
      comment: comment?.trim() ? comment.trim() : undefined,
      consent: true,
    },
    fallback: 'Сервер не принял заявку на оплату. Попробуйте ещё раз.',
    rateLimit: 'Слишком много заявок с этого адреса. Попробуйте позже.',
  })
}

/** Вход: POST /auth/login (лимит 20 попыток за 15 минут с одного IP). */
export function login({ identifier, password }) {
  return request('/auth/login', {
    method: 'POST',
    body: { identifier: identifier.trim(), password },
    fallback: 'Не удалось войти. Попробуйте ещё раз.',
    rateLimit: 'Слишком много попыток входа. Подождите 15 минут и попробуйте снова.',
  })
}

/** Профиль текущего пользователя: GET /users/me. */
export function fetchProfile(token) {
  return request('/users/me', {
    token,
    fallback: 'Не удалось загрузить данные кабинета.',
  })
}

/** Обновление access-токена: POST /auth/refresh (refresh-токен ротируется). */
export function refreshTokens(refreshToken) {
  return request('/auth/refresh', {
    method: 'POST',
    body: { refreshToken },
    fallback: 'Сессия истекла, войдите заново.',
  })
}

/** Завершение сессии на сервере: POST /auth/logout. */
export function logout(refreshToken) {
  return request('/auth/logout', {
    method: 'POST',
    body: { refreshToken },
    fallback: 'Не удалось завершить сессию на сервере.',
  })
}
