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

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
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

  const url = `${BASE}${path}`
  console.info(`[api] → ${method} ${url}`)

  try {
    const response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    })

    const text = await response.text()
    const data = text ? parseJson(text) : null
    const contentType = response.headers.get('content-type') ?? ''

    if (!response.ok) {
      // Статический хостинг без прокси отвечает 405 или HTML: запрос не дошёл до API.
      // Отдельная ветка нужна, чтобы в консоли была причина, а не только «не принято».
      if (!contentType.includes('application/json')) {
        console.error(
          `[api] ← ${response.status} ${response.statusText || ''} ${url}: ответ не JSON (${contentType || 'без content-type'}).`,
          'Похоже, запрос не дошёл до backend: проверьте прокси /api на сайте и VITE_API_URL.',
        )
        throw new ApiError(
          `Сервер ответил ${response.status} вместо JSON. Запрос не дошёл до API — проверьте прокси сайта.`,
          response.status,
        )
      }

      console.error(`[api] ← ${response.status} ${url}:`, data ?? text.slice(0, 300))
      const message = data?.error?.message ?? (response.status === 429 ? rateLimit : fallback)
      throw new ApiError(message, response.status)
    }

    console.info(`[api] ← ${response.status} ${url}`)
    return data
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error?.name === 'AbortError') {
      console.error(`[api] ← таймаут (${TIMEOUT_MS} мс) ${url}`)
      throw new ApiError('Сервер не ответил за 15 секунд. Проверьте соединение и попробуйте снова.')
    }
    console.error(`[api] ← сетевая ошибка ${url}:`, error)
    throw new ApiError('Не удалось связаться с сервером. Проверьте соединение и попробуйте снова.')
  } finally {
    window.clearTimeout(timer)
  }
}

/**
 * Заявка с лендинга: POST /applications (публичный маршрут с лимитом 5 за 10 минут).
 * type — STUDY или JOB; role — роль, выбранная на втором шаге формы.
 */
export function submitApplication({ type, name, phone, email, role, resumeUrl, experience }) {
  return request('/applications', {
    method: 'POST',
    body: {
      type,
      name: name.trim(),
      phone: phone.trim(),
      email: email?.trim() ?? '',
      role,
      resumeUrl: resumeUrl?.trim() || undefined,
      experience: experience?.trim() || undefined,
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
