/**
 * Сессия лендинга: access/refresh-токены и профиль пользователя.
 *
 * Хранится в localStorage, чтобы вход переживал перезагрузку страницы. Любая XSS
 * на сайте получает доступ к токенам, поэтому весь пользовательский ввод
 * выводится через React (без dangerouslySetInnerHTML), а токены живут ограниченное
 * время: access — 15 минут, refresh ротируется при каждом обновлении.
 */

const KEY = 'itadis-session'

export function readSession() {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed?.accessToken || !parsed?.refreshToken || !parsed?.user) return null
    return parsed
  } catch {
    return null
  }
}

export function saveSession(session) {
  try {
    localStorage.setItem(KEY, JSON.stringify(session))
  } catch {
    /* приватный режим браузера: сессия проживёт только до перезагрузки */
  }
}

export function clearSession() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* storage может быть недоступен — выходить всё равно можно */
  }
}
