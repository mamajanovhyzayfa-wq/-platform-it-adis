import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { login } from '../api.js'
import { saveSession } from '../session.js'
import { roles } from '../data.js'
import { Brand, Icon } from '../components/ui.jsx'

/** Панель управления для администратора и менеджера (отдельное приложение admin-web). */
const ADMIN_PANEL_URL = (import.meta.env.VITE_ADMIN_URL ?? '').replace(/\/+$/, '')

/**
 * Вход в кабинет: POST /api/auth/login, токены сохраняются в сессии браузера.
 * Администратор и менеджер попадают в панель управления, остальные роли — в
 * личный кабинет лендинга.
 */
export function LoginPage() {
  const [params] = useSearchParams()
  const role = roles.find((item) => item.slug === params.get('role'))
  const navigate = useNavigate()

  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  async function onSubmit(event) {
    event.preventDefault()
    if (pending) return

    setError('')
    setPending(true)
    try {
      const result = await login({ identifier, password })
      saveSession({ user: result.user, ...result.tokens })

      const staff = result.user.role === 'ADMIN' || result.user.role === 'MANAGER'
      if (staff && ADMIN_PANEL_URL) {
        window.location.assign(ADMIN_PANEL_URL)
        return
      }

      navigate('/account', { replace: true })
    } catch (err) {
      setError(err.message)
      setPending(false)
    }
  }

  return (
    <main id="main" className="login-page">
      <div className="container login-inner">
        <div className="card login-card">
          <Brand size={36} />

          <div className="login-head">
            <h1>Вход в кабинет</h1>
            {role ? (
              <span className="login-role">
                <Icon name={role.icon} className="login-role-icon" />
                {role.title}
              </span>
            ) : (
              <p className="muted">Кабинет ученика, преподавателя, родителя или менеджера.</p>
            )}
          </div>

          <form className="form" onSubmit={onSubmit} noValidate>
            <label className="field">
              <span>Email или телефон</span>
              <input
                name="identifier"
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                placeholder="name@example.com"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck="false"
                required
                disabled={pending}
              />
            </label>

            <label className="field">
              <span>Пароль</span>
              <input
                name="password"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="••••••••"
                autoComplete="current-password"
                required
                disabled={pending}
              />
            </label>

            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}

            <button type="submit" className="button" disabled={pending}>
              {pending ? 'Входим…' : 'Войти'}
            </button>
          </form>

          <p className="muted">
            Нет аккаунта? Оставьте заявку через кнопку «Подать заявку» — менеджер подключит кабинет и пришлёт
            данные для входа.
          </p>

          {import.meta.env.DEV ? (
            <details className="login-demo">
              <summary>Тестовые аккаунты</summary>
              <ul>
                <li>student@itadis.com — ученик</li>
                <li>parent@itadis.com — родитель</li>
                <li>teacher@itadis.com — преподаватель</li>
                <li>manager@itadis.com — менеджер</li>
                <li>admin@itadis.com — администратор</li>
                <li>пароль у всех: 123456</li>
              </ul>
            </details>
          ) : null}

          <div className="login-links">
            <Link to="/#roles">← Все роли</Link>
            <Link to="/#pricing">Тарифы</Link>
          </div>
        </div>
      </div>
    </main>
  )
}
