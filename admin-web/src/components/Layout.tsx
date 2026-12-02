import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { clearSession, getSession } from '../api/client'

/**
 * Разделы панели. Администратор видит всё, менеджер — только заявки:
 * остальные запросы (/admin/*) на сервере закрыты ролью ADMIN.
 */
const links: Array<{ to: string; label: string; end?: boolean; adminOnly?: boolean }> = [
  { to: '/applications', label: 'Заявки' },
  { to: '/', label: 'Обзор', end: true, adminOnly: true },
  { to: '/users', label: 'Пользователи', adminOnly: true },
  { to: '/courses', label: 'Курсы', adminOnly: true },
  { to: '/payments', label: 'Оплаты', adminOnly: true },
  { to: '/schedule', label: 'Расписание', adminOnly: true },
  { to: '/review', label: 'Проверка работ', adminOnly: true },
  { to: '/shop', label: 'Магазин', adminOnly: true },
  { to: '/coins', label: 'IT Coins', adminOnly: true },
  { to: '/audit', label: 'Аудит', adminOnly: true },
]

export function Layout() {
  const navigate = useNavigate()
  const session = getSession()
  const visibleLinks = session?.role === 'MANAGER' ? links.filter((link) => !link.adminOnly) : links

  const logout = () => {
    clearSession()
    navigate('/login', { replace: true })
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">IA</span>
          <div>
            <strong>IT Adis</strong>
            <span className="brand-sub">администрирование</span>
          </div>
        </div>

        <nav className="nav">
          {visibleLinks.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.end}
              className={({ isActive }) => (isActive ? 'nav-link nav-link-active' : 'nav-link')}
            >
              {link.label}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="user">
            {session ? `${session.firstName} ${session.lastName}` : 'Администратор'}
            {session?.role === 'MANAGER' ? <span className="muted small">Менеджер</span> : null}
            <span>{session?.email ?? ''}</span>
          </div>
          <button className="button button-ghost" type="button" onClick={logout}>
            Выйти
          </button>
        </div>
      </aside>

      <main className="content">
        <Outlet />
      </main>
    </div>
  )
}
