/**
 * Клиент публичного API для лендинга.
 *
 * Базовый адрес берётся из VITE_API_URL (например, https://api.itadis.kg/api);
 * по умолчанию — тот же origin, /api. Если собственный адрес не отвечает
 * (Caddy ещё не поднят, нет TLS, домен не резолвится), запрос повторяется на
 * тот же origin /api: тогда вход и заявки держит воркер-прокси сайта.
 * Сработавший адрес запоминается, чтобы не платить двойной попыткой каждый раз.
 * Запросы идут с таймаутом, чтобы форма не висела вечно. Куки не используются:
 * сессия лендинга — Bearer-токены, которые клиент передаёт явно.
 */

const CONFIGURED_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '')
const SAME_ORIGIN_BASE = '/api'

let activeBase = CONFIGURED_BASE || SAME_ORIGIN_BASE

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
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`

  // Порядок попыток: текущий адрес API, затем тот же origin /api.
  // На второй адрес переходим только если первый не дал ответа API вообще
  // (сеть, TLS, таймаут) или ответил не JSON: логическая ошибка API (401, 422)
  // окончательна и повтор не делается.
  const candidates = activeBase === SAME_ORIGIN_BASE ? [activeBase] : [activeBase, SAME_ORIGIN_BASE]
  let lastError = null

  for (let index = 0; index < candidates.length; index += 1) {
    const base = candidates[index]
    const isLast = index === candidates.length - 1
    const url = `${base}${path}`
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), timeout)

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

      // Статический хостинг без прокси отвечает 405 или HTML: запрос не дошёл до API.
      if (!contentType.includes('application/json')) {
        console.error(
          `[api] ← ${response.status} ${response.statusText || ''} ${url}: ответ не JSON (${contentType || 'без content-type'}).`,
        )
        if (!isLast) {
          console.warn(`[api] ${base} не отвечает как API — повторяю на ${candidates[index + 1]}.`)
          activeBase = candidates[index + 1]
          lastError = new ApiError(
            `Сервер ответил ${response.status} вместо JSON. Запрос не дошёл до API.`,
            response.status,
          )
          continue
        }
        throw new ApiError(
          `Сервер ответил ${response.status} вместо JSON. Запрос не дошёл до API — проверьте адрес API в сборке (VITE_API_URL).`,
          response.status,
        )
      }

      if (!response.ok) {
        console.error(`[api] ← ${response.status} ${url}:`, data ?? text.slice(0, 300))
        const message = data?.error?.message ?? (response.status === 429 ? rateLimit : fallback)
        throw new ApiError(message, response.status)
      }

      console.info(`[api] ← ${response.status} ${url}`)
      activeBase = base
      return data
    } catch (error) {
      if (error instanceof ApiError) throw error

      if (error?.name === 'AbortError') {
        console.error(`[api] ← таймаут (${TIMEOUT_MS} мс) ${url}`)
        lastError = new ApiError(
          'Сервер не ответил за 15 секунд. Проверьте соединение и попробуйте снова.',
        )
      } else {
        console.error(`[api] ← сетевая ошибка ${url}:`, error)
        lastError = new ApiError(
          `Не удалось связаться с сервером (${base}). Проверьте соединение и попробуйте снова.`,
        )
      }

      if (isLast) throw lastError
      console.warn(`[api] ${base} недоступен — повторяю на ${candidates[index + 1]}.`)
    } finally {
      window.clearTimeout(timer)
    }
  }

  throw lastError ?? new ApiError('Не удалось связаться с сервером. Попробуйте ещё раз.')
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
