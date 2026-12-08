import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { fetchAdminAuditLogs, logout as logoutRequest } from '../api.js'
import { authorizedRequest } from '../auth.js'
import { clearSession, readSession } from '../session.js'

const dateTimeFormat = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : dateTimeFormat.format(date)
}

function formatMetadata(metadata) {
  if (metadata === null || metadata === undefined) return '—'
  const text = JSON.stringify(metadata)
  return text && text !== '{}' ? text : '—'
}

/**
 * Журнал действий: читает таблицу AuditLog через GET /admin/audit-logs.
 * Доступ проверяет API: не-администратор получит 403.
 */
export function AdminAuditPage() {
  const navigate = useNavigate()
  const [session, setSession] = useState(readSession)
  const [items, setItems] = useState(null)
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [limit] = useState(20)
  const [actionInput, setActionInput] = useState('')
  const [action, setAction] = useState('')
  const [entity, setEntity] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  // Поиск по действию отправляется с задержкой, чтобы не делать запрос на каждую букву.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAction(actionInput.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [actionInput])

  useEffect(() => {
    if (!readSession()) {
      navigate('/login', { replace: true })
      return undefined
    }
    let alive = true
    setLoading(true)
    setError('')
    authorizedRequest((token) => fetchAdminAuditLogs(token, { page, limit, action, entity }))
      .then((payload) => {
        if (!alive) return
        setItems(payload.items)
        setTotal(payload.total)
      })
      .catch((err) => {
        if (!alive) return
        if (err.status === 401) {
          navigate('/login', { replace: true })
          return
        }
        setError(err.message)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [navigate, page, limit, action, entity])

  const pages = Math.max(1, Math.ceil(total / limit))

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

  return (
    <main id="main" className="account-page admin-page">
      <div className="container">
        <header className="student-head">
          <div>
            <p className="eyebrow">Кабинет администратора</p>
            <h1>Журнал действий</h1>
            <p className="muted">Входы, смена ролей, создание курсов и другие действия из таблицы AuditLog.</p>
          </div>
          <div className="account-actions">
            <Link className="button button-outline" to="/admin">
              К управлению
            </Link>
            <button type="button" className="button" onClick={onLogout}>
              Выйти
            </button>
          </div>
        </header>

        <section aria-label="Журнал действий">
          <div className="admin-filters">
            <label className="admin-search">
              <input
                type="search"
                aria-label="Поиск по действию"
                value={actionInput}
                onChange={(event) => setActionInput(event.target.value)}
                placeholder="Действие, например auth.login или course"
              />
            </label>
            <label className="admin-check">
              <span>Объект</span>
              <select
                value={entity}
                onChange={(event) => {
                  setEntity(event.target.value)
                  setPage(1)
                }}
              >
                <option value="">Все</option>
                <option value="user">Вход и профиль (user)</option>
                <option value="User">Роли и блокировка (User)</option>
                <option value="course">Курс</option>
              </select>
            </label>
          </div>

          {error ? (
            <p className="form-error account-error" role="alert">
              {error}
            </p>
          ) : null}

          {items === null && loading ? <p className="muted">Загрузка журнала…</p> : null}

          {items !== null && items.length === 0 ? (
            <p className="muted">Записей по выбранным условиям нет.</p>
          ) : null}

          {items !== null && items.length > 0 ? (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Время</th>
                    <th>Кто</th>
                    <th>Действие</th>
                    <th>Объект</th>
                    <th>Детали</th>
                    <th>IP</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td>{formatDateTime(item.createdAt)}</td>
                      <td>
                        <div className="admin-user">
                          <strong>{item.actor}</strong>
                          {item.actorEmail ? <span className="muted">{item.actorEmail}</span> : null}
                        </div>
                      </td>
                      <td>
                        <code>{item.action}</code>
                      </td>
                      <td>
                        {item.entity}
                        {item.entityId ? <span className="muted"> · {item.entityId}</span> : null}
                      </td>
                      <td>
                        <code>{formatMetadata(item.metadata)}</code>
                      </td>
                      <td>{item.ip ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {pages > 1 ? (
            <nav className="admin-pagination" aria-label="Страницы журнала">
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
