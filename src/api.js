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

/** Дашборд ученика: GET /student/dashboard (курсы, тесты, IT Coins). */
export function fetchStudentDashboard(token) {
  return request('/student/dashboard', {
    token,
    fallback: 'Не удалось загрузить кабинет ученика.',
  })
}

/** Курсы ученика с прогрессом: GET /courses/my. */
export function fetchMyCourses(token) {
  return request('/courses/my', {
    token,
    fallback: 'Не удалось загрузить курсы.',
  })
}

/** Карточка курса с модулями и уроками: GET /courses/:id. */
export function fetchCourse(token, courseId) {
  return request(`/courses/${encodeURIComponent(courseId)}`, {
    token,
    fallback: 'Не удалось загрузить курс.',
  })
}

/** Детали урока: GET /lessons/:id. */
export function fetchLesson(token, lessonId) {
  return request(`/lessons/${encodeURIComponent(lessonId)}`, {
    token,
    fallback: 'Не удалось загрузить урок.',
  })
}

/** Источник видео урока: GET /lessons/:id/playback (html5 или LiveDigital). */
export function fetchLessonPlayback(token, lessonId) {
  return request(`/lessons/${encodeURIComponent(lessonId)}/playback`, {
    token,
    fallback: 'Не удалось получить видео урока.',
  })
}

/** Вопрос AI-помощнику: POST /ai/ask (пока заглушка на сервере). */
export function askAi(token, question, lessonId) {
  return request('/ai/ask', {
    method: 'POST',
    body: { question, ...(lessonId ? { lessonId } : {}) },
    token,
    fallback: 'Не удалось получить ответ AI-помощника.',
  })
}

/** Сохранение позиции плеера: PATCH /lessons/:id/progress. */
export function saveLessonProgress(token, lessonId, positionSeconds) {
  return request(`/lessons/${encodeURIComponent(lessonId)}/progress`, {
    method: 'PATCH',
    body: { positionSeconds: Math.max(0, Math.floor(positionSeconds)) },
    token,
    fallback: 'Не удалось сохранить позицию просмотра.',
  })
}

/** Завершение урока и начисление IT Coins: POST /lessons/:id/complete. */
export function completeLesson(token, lessonId) {
  return request(`/lessons/${encodeURIComponent(lessonId)}/complete`, {
    method: 'POST',
    token,
    fallback: 'Не удалось завершить урок.',
  })
}

/** Баланс IT Coins: GET /coins/balance. */
export function fetchCoinBalance(token) {
  return request('/coins/balance', {
    token,
    fallback: 'Не удалось загрузить баланс IT Coins.',
  })
}

/** История IT Coins и баланс: GET /coins/history. */
export function fetchCoinHistory(token, limit = 10) {
  return request(`/coins/history?limit=${limit}`, {
    token,
    fallback: 'Не удалось загрузить историю IT Coins.',
  })
}

/** Тест для прохождения: GET /tests/:id. */
export function fetchTest(token, testId) {
  return request(`/tests/${encodeURIComponent(testId)}`, {
    token,
    fallback: 'Не удалось загрузить тест.',
  })
}

/** Начало (или продолжение) попытки: POST /tests/:id/start. */
export function startTest(token, testId) {
  return request(`/tests/${encodeURIComponent(testId)}/start`, {
    method: 'POST',
    token,
    fallback: 'Не удалось начать тест.',
  })
}

/** Отправка ответов: POST /tests/:id/submit. Баллы и монеты считает сервер. */
export function submitTest(token, testId, attemptId, answers) {
  return request(`/tests/${encodeURIComponent(testId)}/submit`, {
    method: 'POST',
    body: { attemptId, answers },
    token,
    fallback: 'Не удалось отправить ответы.',
  })
}

/** Товары магазина наград: GET /shop/products. */
export function fetchShopProducts(token) {
  return request('/shop/products', {
    token,
    fallback: 'Не удалось загрузить магазин наград.',
  })
}

/** Заявка на обмен монет: POST /shop/orders. */
export function createShopOrder(token, productId) {
  return request('/shop/orders', {
    method: 'POST',
    body: { productId },
    token,
    fallback: 'Не удалось отправить заявку в магазине.',
  })
}

/** Мои заявки магазина: GET /shop/orders. */
export function fetchShopOrders(token) {
  return request('/shop/orders', {
    token,
    fallback: 'Не удалось загрузить заявки магазина.',
  })
}

/** Кабинет родителя: GET /parent/dashboard (свои дети: успеваемость, посещаемость, отчёты, IT Coins). */
export function fetchParentDashboard(token) {
  return request('/parent/dashboard', {
    token,
    fallback: 'Не удалось загрузить кабинет родителя.',
  })
}

/** Курсы преподавателя: GET /teacher/courses. */
export function fetchTeacherCourses(token) {
  return request('/teacher/courses', {
    token,
    fallback: 'Не удалось загрузить курсы преподавателя.',
  })
}

/**
 * Сданные работы учеников: GET /teacher/submissions.
 * status — PENDING (на проверке), REVIEWED, RETURNED или ALL.
 */
export function fetchTeacherSubmissions(token, { status = 'PENDING', limit = 50, offset = 0 } = {}) {
  const query = new URLSearchParams({ status, limit: String(limit), offset: String(offset) })
  return request(`/teacher/submissions?${query.toString()}`, {
    token,
    fallback: 'Не удалось загрузить сданные работы.',
  })
}

/** Карточка работы с заданием и ответом ученика: GET /teacher/submissions/:id. */
export function fetchTeacherSubmission(token, submissionId) {
  return request(`/teacher/submissions/${encodeURIComponent(submissionId)}`, {
    token,
    fallback: 'Не удалось загрузить работу.',
  })
}

/**
 * Проверка работы: POST /teacher/submissions/:id/review.
 * score — целое от 1 до 100; returnForRevision=true возвращает работу ученику без монет.
 */
export function reviewTeacherSubmission(token, submissionId, { score, comment, returnForRevision = false }) {
  return request(`/teacher/submissions/${encodeURIComponent(submissionId)}/review`, {
    method: 'POST',
    body: { score, comment: comment?.trim() || undefined, returnForRevision },
    token,
    fallback: 'Не удалось сохранить проверку.',
  })
}

/** Создание курса: POST /teacher/courses (сохраняется черновиком). */
export function createTeacherCourse(token, { title, description }) {
  return request('/teacher/courses', {
    method: 'POST',
    body: { title, description },
    token,
    fallback: 'Не удалось создать курс.',
  })
}

/** Создание урока в модуле курса: POST /lessons (TEACHER и ADMIN). */
export function createTeacherLesson(token, { moduleId, title, content, createConference = false }) {
  return request('/lessons', {
    method: 'POST',
    body: { moduleId, title, content, createConference },
    token,
    fallback: 'Не удалось создать урок.',
  })
}

/** Токен входа в конференцию урока: POST /lessons/:id/conference/join. */
export function joinLessonConference(token, lessonId) {
  return request(`/lessons/${encodeURIComponent(lessonId)}/conference/join`, {
    method: 'POST',
    token,
    fallback: 'Не удалось подключиться к конференции.',
  })
}

/** Запуск или завершение конференции преподавателем: POST /lessons/:id/conference/start|stop. */
export function setLessonConferenceActive(token, lessonId, active) {
  return request(`/lessons/${encodeURIComponent(lessonId)}/conference/${active ? 'start' : 'stop'}`, {
    method: 'POST',
    token,
    fallback: 'Не удалось изменить состояние конференции.',
  })
}

/** Запуск или остановка записи комнаты: POST /lessons/:id/conference/record/start|stop. */
export function setLessonConferenceRecording(token, lessonId, recording) {
  return request(
    `/lessons/${encodeURIComponent(lessonId)}/conference/record/${recording ? 'start' : 'stop'}`,
    { method: 'POST', token, fallback: 'Не удалось изменить запись.' },
  )
}

/** Лиды для менеджера: GET /leads (только MANAGER и ADMIN). */
export function fetchManagerLeads(token, { status, search, page = 1, limit = 30 } = {}) {
  const query = new URLSearchParams({ page: String(page), limit: String(limit) })
  if (status) query.set('status', status)
  if (search) query.set('search', search)

  return request(`/leads?${query.toString()}`, {
    token,
    fallback: 'Не удалось загрузить лиды.',
  })
}

/** Лид, заведённый менеджером вручную: POST /manager/leads. */
export function createManagerLead(token, { name, phone, audience = 'STUDENT', message }) {
  return request('/manager/leads', {
    method: 'POST',
    body: { name, phone, audience, ...(message ? { message } : {}) },
    token,
    fallback: 'Не удалось создать лид.',
  })
}

/** Заявки с лендинга: GET /applications (только MANAGER и ADMIN). */
export function fetchManagerApplications(token, { status, type, page = 1, limit = 30 } = {}) {
  const query = new URLSearchParams({ page: String(page), limit: String(limit) })
  if (status) query.set('status', status)
  if (type) query.set('type', type)

  return request(`/applications?${query.toString()}`, {
    token,
    fallback: 'Не удалось загрузить заявки.',
  })
}

/** Статус заявки: PATCH /applications/:id (NEW, REVIEWING, ACCEPTED, REJECTED). */
export function updateManagerApplication(token, applicationId, patch) {
  return request(`/applications/${encodeURIComponent(applicationId)}`, {
    method: 'PATCH',
    body: patch,
    token,
    fallback: 'Не удалось изменить заявку.',
  })
}

/** Курсы для зачисления: GET /manager/enrollment-courses. */
export function fetchManagerEnrollmentCourses(token) {
  return request('/manager/enrollment-courses', {
    token,
    fallback: 'Не удалось загрузить курсы.',
  })
}

/** Зачисление заявки: POST /manager/applications/:id/enroll (создаёт аккаунт ученика). */
export function enrollManagerApplication(token, applicationId, { courseId }) {
  return request(`/manager/applications/${encodeURIComponent(applicationId)}/enroll`, {
    method: 'POST',
    body: { courseId },
    token,
    fallback: 'Не удалось зачислить заявку.',
  })
}

/** Обращения в поддержку: GET /manager/tickets. */
export function fetchManagerTickets(token, { status = 'OPEN' } = {}) {
  const query = new URLSearchParams({ status })
  return request(`/manager/tickets?${query.toString()}`, {
    token,
    fallback: 'Не удалось загрузить обращения.',
  })
}

/** Закрытие обращения: PATCH /manager/tickets/:id. */
export function updateManagerTicket(token, ticketId, patch) {
  return request(`/manager/tickets/${encodeURIComponent(ticketId)}`, {
    method: 'PATCH',
    body: patch,
    token,
    fallback: 'Не удалось изменить обращение.',
  })
}

/** Заказы магазина: GET /manager/shop-orders. */
export function fetchManagerShopOrders(token, { status = 'NEW' } = {}) {
  const query = new URLSearchParams({ status })
  return request(`/manager/shop-orders?${query.toString()}`, {
    token,
    fallback: 'Не удалось загрузить заказы магазина.',
  })
}

/** Отметка «Выдано»: PATCH /manager/shop-orders/:id/issue. */
export function issueManagerShopOrder(token, orderId) {
  return request(`/manager/shop-orders/${encodeURIComponent(orderId)}/issue`, {
    method: 'PATCH',
    token,
    fallback: 'Не удалось отметить награду выданной.',
  })
}

/** Сводка админки: GET /admin/dashboard (ученики, преподаватели, курсы). */
export function fetchAdminDashboard(token) {
  return request('/admin/dashboard', {
    token,
    fallback: 'Не удалось загрузить аналитику.',
  })
}

/**
 * Пользователи платформы: GET /admin/users.
 * params: { search, role, onlyBlocked, page, limit }.
 */
export function fetchAdminUsers(token, { search, role, onlyBlocked, page = 1, limit = 20 } = {}) {
  const query = new URLSearchParams({ page: String(page), limit: String(limit) })
  if (search) query.set('search', search)
  if (role) query.set('role', role)
  if (onlyBlocked) query.set('onlyBlocked', 'true')

  return request(`/admin/users?${query.toString()}`, {
    token,
    fallback: 'Не удалось загрузить пользователей.',
  })
}

/** Транзакции IT Coins для админки: GET /admin/coin-transactions. */
export function fetchAdminCoinTransactions(token, { page = 1, limit = 20, sourceType, search } = {}) {
  const query = new URLSearchParams({ page: String(page), limit: String(limit) })
  if (sourceType) query.set('sourceType', sourceType)
  if (search) query.set('search', search)

  return request(`/admin/coin-transactions?${query.toString()}`, {
    token,
    fallback: 'Не удалось загрузить транзакции IT Coins.',
  })
}

/** Гистограмма дохода IT Coins по дням: GET /admin/coins/chart. */
export function fetchAdminCoinChart(token, { days = 14 } = {}) {
  return request(`/admin/coins/chart?days=${days}`, {
    token,
    fallback: 'Не удалось загрузить график дохода.',
  })
}

/** Ручное начисление или списание: POST /coins/award (amount со знаком, причина обязательна). */
export function awardAdminCoins(token, { studentId, amount, reason }) {
  return request('/coins/award', {
    method: 'POST',
    body: { studentId, amount, reason },
    token,
    fallback: 'Не удалось изменить баланс ученика.',
  })
}

/** Смена роли или блокировка: PATCH /admin/users/:id. */
export function updateAdminUser(token, userId, patch) {
  return request(`/admin/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: patch,
    token,
    fallback: 'Не удалось сохранить изменения пользователя.',
  })
}

/**
 * Журнал действий из таблицы AuditLog: GET /admin/audit-logs.
 * params: { page, limit, action (подстрока), entity }.
 */
export function fetchAdminAuditLogs(token, { page = 1, limit = 20, action, entity } = {}) {
  const query = new URLSearchParams({ page: String(page), limit: String(limit) })
  if (action) query.set('action', action)
  if (entity) query.set('entity', entity)

  return request(`/admin/audit-logs?${query.toString()}`, {
    token,
    fallback: 'Не удалось загрузить журнал действий.',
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
