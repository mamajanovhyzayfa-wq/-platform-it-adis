import { ApiError, refreshTokens } from './api.js'
import { clearSession, readSession, saveSession } from './session.js'

// Общее обновление сессии для всех параллельных запросов. Refresh-токен ротируется
// сервером, поэтому второй одновременный refresh с тем же токеном вернёт 401 и
// сломал бы сессию. Поэтому одновременные вызовы ждут один и тот же промис.
let inFlightRenewal = null

/**
 * Обновляет сессию по refresh-токену. `stored` — сессия, с которой был сделан
 * запрос, упавший с 401. Если другой запрос уже успел обновить сессию, возвращается
 * актуальная сессия без повторного обращения к серверу.
 */
export function renewSession(stored) {
  const current = readSession()
  if (current && current.refreshToken !== stored.refreshToken) return Promise.resolve(current)
  if (inFlightRenewal) return inFlightRenewal

  inFlightRenewal = (async () => {
    try {
      const refreshed = await refreshTokens(stored.refreshToken)
      const next = { ...stored, ...refreshed.tokens, user: refreshed.user }
      saveSession(next)
      return next
    } catch {
      const latest = readSession()
      if (!latest || latest.refreshToken === stored.refreshToken) clearSession()
      throw new ApiError('Сессия истекла, войдите заново', 401)
    } finally {
      inFlightRenewal = null
    }
  })()
  return inFlightRenewal
}

/**
 * Запрос от имени вошедшего пользователя.
 *
 * Если access-токен истёк, сессия один раз обновляется по refresh-токену; если
 * обновление не удалось, сессия очищается, а вызывающая страница уводит на вход.
 */
export async function authorizedRequest(fn) {
  const stored = readSession()
  if (!stored) throw new ApiError('Требуется вход в кабинет', 401)

  try {
    return await fn(stored.accessToken)
  } catch (error) {
    if (error?.status !== 401) throw error
    const next = await renewSession(stored)
    return fn(next.accessToken)
  }
}
