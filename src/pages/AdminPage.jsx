import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  awardAdminCoins,
  fetchAdminCoinChart,
  fetchAdminCoinTransactions,
  fetchAdminDashboard,
  fetchAdminUsers,
  logout as logoutRequest,
  updateAdminUser,
} from '../api.js'
import { authorizedRequest } from '../auth.js'
import { clearSession, readSession } from '../session.js'
import { Icon } from '../components/ui.jsx'

const ROLE_LABELS = {
  STUDENT: 'Ученик',
  TEACHER: 'Преподаватель',
  MANAGER: 'Менеджер',
  ADMIN: 'Администратор',
  PARENT: 'Родитель',
}

const ROLES = ['STUDENT', 'TEACHER', 'MANAGER', 'ADMIN', 'PARENT']

const COIN_SOURCE_LABELS = {
  LESSON: 'Урок',
  TEST: 'Тест',
  HOMEWORK: 'Домашнее задание',
  ATTENDANCE: 'Занятие',
  ACHIEVEMENT: 'Достижение',
  SHOP: 'Магазин',
  MANUAL: 'Вручную',
}

const COIN_SOURCES = Object.keys(COIN_SOURCE_LABELS)

const shortDateFormat = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit' })

function formatShortDate(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : shortDateFormat.format(date)
}

const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })

function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : dateFormat.format(date)
}

/**
 * Кабинет администратора: аналитика и управление пользователями.
 *
 * Список, поиск, фильтры и пагинация выполняются на сервере
 * (GET /admin/users), смена роли — через PATCH /admin/users/:id с записью в аудит.
 * Доступ проверяет API: не-администратор получит 403.
 */
export function AdminPage() {
  const navigate = useNavigate()
  const [session, setSession] = useState(readSession)
  const [analytics, setAnalytics] = useState(null)
  const [users, setUsers] = useState(null)
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [limit] = useState(20)

  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [role, setRole] = useState('')
  const [onlyBlocked, setOnlyBlocked] = useState(false)

  const [drafts, setDrafts] = useState({})
  const [savingId, setSavingId] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [chart, setChart] = useState(null)
  const [coins, setCoins] = useState(null)
  const [coinTotal, setCoinTotal] = useState(0)
  const [coinPage, setCoinPage] = useState(1)
  const [coinLimit] = useState(15)
  const [coinSource, setCoinSource] = useState('')
  const [coinSearchInput, setCoinSearchInput] = useState('')
  const [coinSearch, setCoinSearch] = useState('')
  const [students, setStudents] = useState([])
  const [awardForm, setAwardForm] = useState({ studentId: '', direction: 'award', amount: '', reason: '' })
  const [awardSaving, setAwardSaving] = useState(false)
  const [awardError, setAwardError] = useState('')
  // Растёт после ручной операции — по нему перезагружаются график и таблица.
  const [financeVersion, setFinanceVersion] = useState(0)

  // Поиск отправляется с задержкой, чтобы не делать запрос на каждую букву.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    if (!readSession()) {
      navigate('/login', { replace: true })
      return undefined
    }
    let alive = true
    authorizedRequest((token) => fetchAdminDashboard(token))
      .then((payload) => {
        if (alive) setAnalytics(payload)
      })
      .catch((err) => {
        if (!alive) return
        if (err.status === 401) {
          navigate('/login', { replace: true })
          return
        }
        setError(err.message)
      })
    return () => {
      alive = false
    }
  }, [navigate])

  useEffect(() => {
    if (!readSession()) return undefined
    let alive = true
    authorizedRequest((token) =>
      fetchAdminUsers(token, { search, role: role || undefined, onlyBlocked, page, limit }),
    )
      .then((payload) => {
        if (!alive) return
        setUsers(payload.items)
        setTotal(payload.total)
        setDrafts({})
      })
      .catch((err) => {
        if (!alive) return
        if (err.status === 401) {
          navigate('/login', { replace: true })
          return
        }
        setError(err.message)
      })
    return () => {
      alive = false
    }
  }, [search, role, onlyBlocked, page, limit, navigate])

  // Поиск по транзакциям — тоже с задержкой, чтобы не запрашивать на каждую букву.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setCoinSearch(coinSearchInput.trim())
      setCoinPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [coinSearchInput])

  useEffect(() => {
    if (!readSession()) return undefined
    let alive = true
    authorizedRequest((token) => fetchAdminCoinChart(token, { days: 14 }))
      .then((payload) => {
        if (alive) setChart(payload)
      })
      .catch((err) => {
        if (alive && err.status !== 401) setError(err.message)
      })
    return () => {
      alive = false
    }
  }, [financeVersion])

  useEffect(() => {
    if (!readSession()) return undefined
    let alive = true
    authorizedRequest((token) =>
      fetchAdminCoinTransactions(token, {
        page: coinPage,
        limit: coinLimit,
        sourceType: coinSource || undefined,
        search: coinSearch || undefined,
      }),
    )
      .then((payload) => {
        if (!alive) return
        setCoins(payload.items)
        setCoinTotal(payload.total)
      })
      .catch((err) => {
        if (!alive) return
        if (err.status === 401) {
          navigate('/login', { replace: true })
          return
        }
        setError(err.message)
      })
    return () => {
      alive = false
    }
  }, [coinPage, coinLimit, coinSource, coinSearch, financeVersion, navigate])

  useEffect(() => {
    if (!readSession()) return undefined
    let alive = true
    authorizedRequest((token) => fetchAdminUsers(token, { role: 'STUDENT', page: 1, limit: 100 }))
      .then((payload) => {
        if (alive) setStudents(payload.items ?? [])
      })
      .catch((err) => {
        if (alive && err.status !== 401) setError(err.message)
      })
    return () => {
      alive = false
    }
  }, [])

  async function onAwardCoins(event) {
    event.preventDefault()
    if (awardSaving) return

    const amount = Number(awardForm.amount)
    const reason = awardForm.reason.trim()
    if (!awardForm.studentId) {
      setAwardError('Выберите ученика.')
      return
    }
    if (!Number.isInteger(amount) || amount <= 0) {
      setAwardError('Сумма должна быть целым положительным числом.')
      return
    }
    if (reason.length < 3) {
      setAwardError('Укажите причину — не короче 3 символов.')
      return
    }

    const signed = awardForm.direction === 'deduct' ? -amount : amount
    setAwardSaving(true)
    setAwardError('')
    setError('')
    setNotice('')
    try {
      const result = await authorizedRequest((token) =>
        awardAdminCoins(token, { studentId: awardForm.studentId, amount: signed, reason }),
      )
      setAwardForm((current) => ({ ...current, amount: '', reason: '' }))
      setNotice(
        signed > 0
          ? `Начислено ${amount} IT Coins. Новый баланс: ${result.balance}.`
          : `Списано ${amount} IT Coins. Новый баланс: ${result.balance}.`,
      )
      setFinanceVersion((value) => value + 1)
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true })
        return
      }
      setAwardError(err.message)
    } finally {
      setAwardSaving(false)
    }
  }

  const coinPages = Math.max(1, Math.ceil(coinTotal / coinLimit))
  const chartMax = Math.max(1, ...(chart?.days ?? []).map((day) => day.awarded))

  const pages = Math.max(1, Math.ceil(total / limit))
  const currentUser = session?.user

  const stats = useMemo(
    () => [
      { label: 'Всего учеников', value: analytics?.users.students ?? '—', icon: 'book' },
      { label: 'Преподавателей', value: analytics?.users.teachers ?? '—', icon: 'board' },
      { label: 'Администраторов', value: analytics?.users.admins ?? '—', icon: 'shield' },
      { label: 'Активных курсов', value: analytics?.courses.active ?? '—', icon: 'layers' },
    ],
    [analytics],
  )

  function roleValue(user) {
    return drafts[user.id] ?? user.role
  }

  async function onSaveRole(user) {
    const nextRole = roleValue(user)
    if (nextRole === user.role) {
      setNotice('Роль не изменилась.')
      return
    }

    setSavingId(user.id)
    setError('')
    setNotice('')
    try {
      const updated = await authorizedRequest((token) => updateAdminUser(token, user.id, { role: nextRole }))
      setUsers((current) => current.map((item) => (item.id === user.id ? { ...item, role: updated.role } : item)))
      setDrafts((current) => {
        const next = { ...current }
        delete next[user.id]
        return next
      })
      setNotice(`Роль пользователя ${user.email} изменена на «${ROLE_LABELS[updated.role] ?? updated.role}».`)
      const refreshed = await authorizedRequest((token) => fetchAdminDashboard(token))
      setAnalytics(refreshed)
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true })
        return
      }
      setError(err.message)
    } finally {
      setSavingId(null)
    }
  }

  async function onToggleActive(user) {
    setSavingId(user.id)
    setError('')
    setNotice('')
    try {
      const updated = await authorizedRequest((token) =>
        updateAdminUser(token, user.id, { isActive: !user.isActive }),
      )
      setUsers((current) =>
        current.map((item) => (item.id === user.id ? { ...item, isActive: updated.isActive } : item)),
      )
      setNotice(
        updated.isActive
          ? `Доступ для ${user.email} восстановлен.`
          : `Пользователь ${user.email} заблокирован.`,
      )
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true })
        return
      }
      setError(err.message)
    } finally {
      setSavingId(null)
    }
  }

  function onLogout() {
    const current = readSession()
    clearSession()
    setSession(null)
    navigate('/login', { replace: true })
    if (current?.refreshToken) {
      logoutRequest(current.refreshToken).catch(() => {
        /* локальная сессия уже удалена */
      })
    }
  }

  if (!session) return null

  if (currentUser?.role !== 'ADMIN') {
    return (
      <main id="main" className="account-page">
        <div className="container">
          <h1>Кабинет администратора</h1>
          <p className="form-error account-error" role="alert">
            Раздел доступен только администратору. Войдите под учётной записью администратора.
          </p>
          <div className="account-actions">
            <Link className="button" to="/account">
              В личный кабинет
            </Link>
            <Link className="button button-outline" to="/login?role=admin">
              Сменить аккаунт
            </Link>
          </div>
        </div>
      </main>
    )
  }

  return (
    <main id="main" className="account-page admin-page">
      <div className="container">
        <header className="student-head">
          <div>
            <p className="eyebrow">Кабинет администратора</p>
            <h1>Управление платформой</h1>
            <p className="muted">Пользователи, роли и сводка по платформе — на одном экране.</p>
          </div>
          <div className="account-actions">
            <Link className="button button-outline" to="/admin/audit">
              Журнал действий
            </Link>
            <Link className="button button-outline" to="/account">
              Личный кабинет
            </Link>
            <button type="button" className="button" onClick={onLogout}>
              Выйти
            </button>
          </div>
        </header>

        <section className="admin-analytics" aria-label="Аналитика">
          {stats.map((item) => (
            <article className="card admin-stat" key={item.label}>
              <span className="student-course-icon" aria-hidden="true">
                <Icon name={item.icon} />
              </span>
              <div>
                <span className="student-stat-label">{item.label}</span>
                <strong className="student-stat-value">{item.value}</strong>
              </div>
            </article>
          ))}
        </section>

        {error ? (
          <p className="form-error account-error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? <p className="login-notice account-error">{notice}</p> : null}

        <section className="student-section" aria-labelledby="admin-finance-title">
          <div className="student-section-head">
            <h2 id="admin-finance-title">Финансы и IT Coins</h2>
            <span className="muted">
              За 14 дней: начислено {chart?.totals.awarded ?? '—'} · списано {chart?.totals.spent ?? '—'}
            </span>
          </div>

          <div className="finance-grid">
            <article className="card finance-chart" aria-labelledby="admin-chart-title">
              <h3 id="admin-chart-title">График дохода</h3>
              <p className="muted">Начисленные IT Coins по дням за последние 14 дней.</p>
              {!chart ? (
                <p className="muted account-loading">Загружаем график…</p>
              ) : (
                <div
                  className="finance-bars"
                  role="img"
                  aria-label={`Начислено ${chart.totals.awarded} IT Coins за 14 дней`}
                >
                  {chart.days.map((day) => (
                    <div
                      className="finance-bar-col"
                      key={day.date}
                      title={`${formatShortDate(day.date)}: начислено ${day.awarded}, списано ${day.spent}`}
                    >
                      <span className="finance-bar-value">{day.awarded > 0 ? day.awarded : ''}</span>
                      <span
                        className="finance-bar"
                        style={{ height: `${Math.max(2, Math.round((day.awarded / chartMax) * 100))}%` }}
                      />
                      <span className="finance-bar-label">{formatShortDate(day.date)}</span>
                    </div>
                  ))}
                </div>
              )}
            </article>

            <form className="card finance-award" onSubmit={onAwardCoins} noValidate>
              <h3>Начислить или списать</h3>
              <p className="muted">Причина обязательна: она попадёт в историю транзакций и в уведомление ученику.</p>

              <label className="field">
                <span>Ученик</span>
                <select
                  value={awardForm.studentId}
                  onChange={(event) => setAwardForm((current) => ({ ...current, studentId: event.target.value }))}
                  aria-label="Ученик"
                  required
                >
                  <option value="">Выберите ученика</option>
                  {students.map((student) => {
                    const name = [student.firstName, student.lastName].filter(Boolean).join(' ') || student.email
                    return (
                      <option key={student.id} value={student.id}>
                        {name} · {student.email}
                      </option>
                    )
                  })}
                </select>
              </label>

              <div className="finance-award-row">
                <label className="field">
                  <span>Операция</span>
                  <select
                    value={awardForm.direction}
                    onChange={(event) => setAwardForm((current) => ({ ...current, direction: event.target.value }))}
                    aria-label="Тип операции"
                  >
                    <option value="award">Начислить</option>
                    <option value="deduct">Списать</option>
                  </select>
                </label>
                <label className="field">
                  <span>Сумма, IT Coins</span>
                  <input
                    name="amount"
                    type="number"
                    min="1"
                    max="1000"
                    step="1"
                    value={awardForm.amount}
                    onChange={(event) => setAwardForm((current) => ({ ...current, amount: event.target.value }))}
                    placeholder="50"
                    required
                  />
                </label>
              </div>

              <label className="field">
                <span>Причина</span>
                <input
                  name="reason"
                  value={awardForm.reason}
                  onChange={(event) => setAwardForm((current) => ({ ...current, reason: event.target.value }))}
                  placeholder="Например: победа в хакатоне"
                  maxLength={200}
                  required
                />
              </label>

              {awardError ? (
                <p className="form-error" role="alert">
                  {awardError}
                </p>
              ) : null}

              <button type="submit" className="button" disabled={awardSaving}>
                {awardSaving ? 'Сохраняем…' : awardForm.direction === 'deduct' ? 'Списать' : 'Начислить'}
              </button>
            </form>
          </div>

          <div className="admin-filters">
            <label className="admin-search">
              <Icon name="coin" className="login-role-icon" />
              <input
                type="search"
                value={coinSearchInput}
                onChange={(event) => setCoinSearchInput(event.target.value)}
                placeholder="Поиск по ученику или причине"
                aria-label="Поиск по транзакциям IT Coins"
              />
            </label>

            <select
              value={coinSource}
              onChange={(event) => {
                setCoinSource(event.target.value)
                setCoinPage(1)
              }}
              aria-label="Фильтр по источнику начисления"
            >
              <option value="">Все источники</option>
              {COIN_SOURCES.map((source) => (
                <option key={source} value={source}>
                  {COIN_SOURCE_LABELS[source]}
                </option>
              ))}
            </select>
          </div>

          {!coins ? (
            <p className="muted">Загружаем транзакции…</p>
          ) : coins.length === 0 ? (
            <p className="muted">Транзакций по выбранным условиям нет.</p>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">Кому</th>
                    <th scope="col">Кто начислил</th>
                    <th scope="col">Сколько</th>
                    <th scope="col">За что</th>
                    <th scope="col">Источник</th>
                    <th scope="col">Дата</th>
                  </tr>
                </thead>
                <tbody>
                  {coins.map((item) => {
                    const studentName = [item.user?.firstName, item.user?.lastName].filter(Boolean).join(' ')
                    return (
                      <tr key={item.id}>
                        <td>
                          <div className="admin-user">
                            <strong>{studentName || item.user?.email || '—'}</strong>
                            {item.user?.email ? <span className="muted">{item.user.email}</span> : null}
                          </div>
                        </td>
                        <td>{item.awardedBy?.name ?? 'Система'}</td>
                        <td>
                          <span className={item.amount >= 0 ? 'finance-plus' : 'finance-minus'}>
                            {item.amount >= 0 ? '+' : '−'}
                            {Math.abs(item.amount)}
                          </span>
                        </td>
                        <td>{item.reason}</td>
                        <td>{COIN_SOURCE_LABELS[item.sourceType] ?? item.sourceType ?? '—'}</td>
                        <td>{formatDate(item.createdAt)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {coinPages > 1 ? (
            <nav className="admin-pagination" aria-label="Страницы транзакций">
              <button
                type="button"
                className="button button-sm button-outline"
                onClick={() => setCoinPage((current) => Math.max(1, current - 1))}
                disabled={coinPage <= 1}
              >
                ← Назад
              </button>
              <span className="muted">
                Страница {coinPage} из {coinPages}
              </span>
              <button
                type="button"
                className="button button-sm button-outline"
                onClick={() => setCoinPage((current) => Math.min(coinPages, current + 1))}
                disabled={coinPage >= coinPages}
              >
                Вперёд →
              </button>
            </nav>
          ) : null}
        </section>

        <section className="student-section" aria-labelledby="admin-users-title">
          <div className="student-section-head">
            <h2 id="admin-users-title">Пользователи</h2>
            <span className="muted">Найдено: {total}</span>
          </div>

          <div className="admin-filters">
            <label className="admin-search">
              <Icon name="users" className="login-role-icon" />
              <input
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Поиск по имени, email или телефону"
                aria-label="Поиск пользователей"
              />
            </label>

            <select
              value={role}
              onChange={(event) => {
                setRole(event.target.value)
                setPage(1)
              }}
              aria-label="Фильтр по роли"
            >
              <option value="">Все роли</option>
              {ROLES.map((item) => (
                <option key={item} value={item}>
                  {ROLE_LABELS[item]}
                </option>
              ))}
            </select>

            <label className="admin-check">
              <input
                type="checkbox"
                checked={onlyBlocked}
                onChange={(event) => {
                  setOnlyBlocked(event.target.checked)
                  setPage(1)
                }}
              />
              <span>Только заблокированные</span>
            </label>
          </div>

          {!users ? (
            <p className="muted">Загружаем пользователей…</p>
          ) : users.length === 0 ? (
            <p className="muted">По выбранным условиям пользователей нет.</p>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">Пользователь</th>
                    <th scope="col">Роль</th>
                    <th scope="col">Курсы</th>
                    <th scope="col">Статус</th>
                    <th scope="col">Регистрация</th>
                    <th scope="col">Действия</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((user) => {
                    const isSelf = user.id === currentUser.id
                    const name = [user.firstName, user.lastName].filter(Boolean).join(' ') || 'Без имени'
                    const changed = roleValue(user) !== user.role
                    return (
                      <tr key={user.id}>
                        <td>
                          <div className="admin-user">
                            <strong>{name}</strong>
                            <span className="muted">{user.email}</span>
                            {user.phone ? <span className="muted">{user.phone}</span> : null}
                          </div>
                        </td>
                        <td>
                          <select
                            value={roleValue(user)}
                            onChange={(event) =>
                              setDrafts((current) => ({ ...current, [user.id]: event.target.value }))
                            }
                            aria-label={`Роль ${user.email}`}
                            disabled={isSelf || savingId === user.id}
                          >
                            {ROLES.map((item) => (
                              <option key={item} value={item}>
                                {ROLE_LABELS[item]}
                              </option>
                            ))}
                          </select>
                          {isSelf ? <span className="admin-hint">Свою роль изменить нельзя</span> : null}
                        </td>
                        <td>{user.courses}</td>
                        <td>
                          <span className={user.isActive ? 'admin-status admin-status-ok' : 'admin-status admin-status-off'}>
                            {user.isActive ? 'Активен' : 'Заблокирован'}
                          </span>
                        </td>
                        <td>{formatDate(user.createdAt)}</td>
                        <td>
                          <div className="admin-row-actions">
                            <button
                              type="button"
                              className="button button-sm"
                              onClick={() => onSaveRole(user)}
                              disabled={isSelf || savingId !== null || !changed}
                            >
                              {savingId === user.id ? '…' : 'Сменить роль'}
                            </button>
                            <button
                              type="button"
                              className="button button-sm button-outline"
                              onClick={() => onToggleActive(user)}
                              disabled={isSelf || savingId !== null}
                            >
                              {user.isActive ? 'Заблокировать' : 'Разблокировать'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {pages > 1 ? (
            <nav className="admin-pagination" aria-label="Страницы пользователей">
              <button
                type="button"
                className="button button-sm button-outline"
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                disabled={page <= 1}
              >
                ← Назад
              </button>
              <span className="muted">
                Страница {page} из {pages}
              </span>
              <button
                type="button"
                className="button button-sm button-outline"
                onClick={() => setPage((current) => Math.min(pages, current + 1))}
                disabled={page >= pages}
              >
                Вперёд →
              </button>
            </nav>
          ) : null}
        </section>
      </div>
    </main>
  )
}
