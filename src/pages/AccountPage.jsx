import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { fetchProfile, logout as logoutRequest } from '../api.js'
import { renewSession } from '../auth.js'
import { clearSession, readSession } from '../session.js'
import { roles } from '../data.js'
import { Icon } from '../components/ui.jsx'

const ROLE_LABELS = {
  STUDENT: 'Ученик',
  TEACHER: 'Преподаватель',
  PARENT: 'Родитель',
  ADMIN: 'Администратор',
  MANAGER: 'Менеджер',
}

/** Панель управления: доступна администратору и менеджеру, если задан её адрес. */
const ADMIN_PANEL_URL = (import.meta.env.VITE_ADMIN_URL ?? '').replace(/\/+$/, '')

const ROLE_SLUGS = {
  STUDENT: 'student',
  TEACHER: 'teacher',
  PARENT: 'parent',
  ADMIN: 'admin',
  MANAGER: 'manager',
}

/**
 * Личный кабинет: профиль, баланс IT Coins и курсы из GET /api/users/me.
 * Если access-токен истёк, сессия обновляется по refresh-токену; если и он
 * недействителен — выход и возврат на страницу входа.
 */
export function AccountPage() {
  const navigate = useNavigate()
  const [session, setSession] = useState(readSession)
  const [profile, setProfile] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    const stored = readSession()

    if (!stored) {
      navigate('/login', { replace: true })
      return undefined
    }

    ;(async () => {
      try {
        const data = await fetchProfile(stored.accessToken)
        if (alive) setProfile(data)
      } catch (err) {
        if (!alive) return
        if (err.status !== 401) {
          setError(err.message)
          return
        }

        try {
          const next = await renewSession(stored)
          const data = await fetchProfile(next.accessToken)
          if (!alive) return
          setSession(next)
          setProfile(data)
        } catch {
          clearSession()
          navigate('/login', { replace: true })
        }
      }
    })()

    return () => {
      alive = false
    }
  }, [navigate])

  function onLogout() {
    const current = session
    clearSession()
    setSession(null)
    navigate('/login', { replace: true })
    if (current?.refreshToken) {
      logoutRequest(current.refreshToken).catch(() => {
        /* сервер недоступен — локальная сессия уже удалена */
      })
    }
  }

  if (!session) return null

  const user = profile ?? session.user
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email
  const roleTitle = ROLE_LABELS[user.role] ?? user.role
  const role = roles.find((item) => item.slug === ROLE_SLUGS[user.role])

  return (
    <main id="main" className="account-page">
      <div className="container">
        <header className="account-head">
          <p className="eyebrow">Личный кабинет</p>
          <h1>{name}</h1>

          <div className="account-meta">
            <span className="login-role">
              <Icon name={role?.icon ?? 'shield'} className="login-role-icon" />
              {roleTitle}
            </span>
            <span className="muted">{user.email}</span>
            {user.phone ? <span className="muted">{user.phone}</span> : null}
          </div>

          <div className="account-actions">
            {user.role === 'ADMIN' ? (
              <Link className="button" to="/admin">
                Панель управления
              </Link>
            ) : null}
            {user.role === 'TEACHER' ? (
              <Link className="button" to="/teacher">
                Конструктор курсов
              </Link>
            ) : null}
            {user.role === 'PARENT' ? (
              <Link className="button" to="/parent">
                Кабинет родителя
              </Link>
            ) : null}
            {user.role === 'MANAGER' ? (
              <Link className="button" to="/manager">
                Кабинет менеджера
              </Link>
            ) : null}
            {user.role === 'MANAGER' && ADMIN_PANEL_URL ? (
              <a className="button button-outline" href={ADMIN_PANEL_URL}>
                Панель управления
              </a>
            ) : null}
            {role ? (
              <Link className="button button-outline" to={`/roles/${role.slug}`}>
                О кабинете роли
              </Link>
            ) : null}
            <button type="button" className="button" onClick={onLogout}>
              Выйти
            </button>
          </div>
        </header>

        {error ? (
          <p className="form-error account-error" role="alert">
            {error}
          </p>
        ) : null}

        {!profile && !error ? <p className="muted account-loading">Загружаем данные кабинета…</p> : null}

        {profile ? (
          <div className="account-grid">
            <article className="card account-card">
              <h2>Баланс IT Coins</h2>
              <p className="account-balance">{profile.coinBalance}</p>
              <p className="muted">
                Монеты начисляются за посещение занятий, домашние задания и пройденные тесты.
              </p>
            </article>

            <article className="card account-card">
              <h2>Мои курсы</h2>
              {profile.courses.length === 0 ? (
                <p className="muted">
                  Вы пока не записаны ни на один курс. Курсы появятся здесь после зачисления.
                </p>
              ) : (
                <ul className="account-list">
                  {profile.courses.map((item) => (
                    <li key={item.enrollmentId}>
                      <div className="account-course">
                        <Link to={`/account/courses/${item.course.id}`}>
                          <strong>{item.course.title}</strong>
                        </Link>
                        <span className="muted">{item.course.teacher}</span>
                      </div>
                      <span className="account-progress" aria-hidden="true">
                        <span style={{ width: `${Math.min(100, Math.max(0, item.progress))}%` }} />
                      </span>
                      <Link className="button button-outline" to={`/account/courses/${item.course.id}`}>
                        Открыть
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          </div>
        ) : null}
      </div>
    </main>
  )
}
