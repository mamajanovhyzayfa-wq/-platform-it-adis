import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  createManagerLead,
  enrollManagerApplication,
  fetchManagerApplications,
  fetchManagerEnrollmentCourses,
  fetchManagerLeads,
  fetchManagerShopOrders,
  fetchManagerTickets,
  issueManagerShopOrder,
  logout as logoutRequest,
  updateManagerApplication,
  updateManagerTicket,
} from '../api.js'
import { authorizedRequest } from '../auth.js'
import { clearSession, readSession } from '../session.js'
import { Icon } from '../components/ui.jsx'

const LEAD_STATUS_LABELS = {
  NEW: 'Новый',
  CONTACTED: 'Связались',
  CONVERTED: 'Записан',
  REJECTED: 'Отклонён',
}

const LEAD_AUDIENCE_LABELS = {
  STUDENT: 'Ученик',
  PARENT: 'Родитель',
  PARTNER: 'Партнёр',
}

const APPLICATION_STATUS_LABELS = {
  NEW: 'Новая',
  REVIEWING: 'В работе',
  ACCEPTED: 'Зачислена',
  REJECTED: 'Отклонена',
}

const TICKET_STATUS_LABELS = {
  OPEN: 'Открыто',
  IN_PROGRESS: 'В работе',
  CLOSED: 'Закрыто',
}

const ORDER_STATUS_LABELS = {
  NEW: 'Новая',
  APPROVED: 'Одобрена',
  ISSUED: 'Выдана',
  REJECTED: 'Отклонена',
}

const LEVEL_LABELS = {
  BEGINNER: 'Начальный',
  INTERMEDIATE: 'Средний',
  ADVANCED: 'Продвинутый',
}

const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function formatDate(value) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : dateFormat.format(date)
}

/**
 * Кабинет менеджера: CRM лидов, заявки с лендинга, обращения в поддержку
 * и выдача наград магазина. Все действия идут на сервер: лид создаётся через
 * POST /manager/leads, заявка получает статус или зачисление, обращение
 * закрывается, награда отмечается как выданная.
 */
export function ManagerPage() {
  const navigate = useNavigate()
  const [session, setSession] = useState(readSession)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [leads, setLeads] = useState(null)
  const [leadName, setLeadName] = useState('')
  const [leadPhone, setLeadPhone] = useState('')
  const [leadSaving, setLeadSaving] = useState(false)
  const [leadError, setLeadError] = useState('')

  const [applications, setApplications] = useState(null)
  const [courses, setCourses] = useState([])
  const [enrollTarget, setEnrollTarget] = useState(null)
  const [enrollCourse, setEnrollCourse] = useState('')
  const [enrollSaving, setEnrollSaving] = useState(false)
  const [enrollError, setEnrollError] = useState('')
  const [enrollResult, setEnrollResult] = useState(null)

  const [tickets, setTickets] = useState(null)
  const [ticketFilter, setTicketFilter] = useState('OPEN')

  const [orders, setOrders] = useState(null)
  const [busyId, setBusyId] = useState(null)

  useEffect(() => {
    if (!readSession()) {
      navigate('/login', { replace: true })
      return undefined
    }

    let alive = true
    authorizedRequest(async (token) => {
      const [leadData, applicationData, ticketData, orderData] = await Promise.all([
        fetchManagerLeads(token, { limit: 30 }),
        fetchManagerApplications(token, { limit: 30 }),
        fetchManagerTickets(token, { status: 'OPEN' }),
        fetchManagerShopOrders(token, { status: 'NEW' }),
      ])
      return { leadData, applicationData, ticketData, orderData }
    })
      .then((payload) => {
        if (!alive) return
        setLeads(payload.leadData.items ?? [])
        setApplications(payload.applicationData.items ?? [])
        setTickets(payload.ticketData.items ?? [])
        setOrders(payload.orderData.items ?? [])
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

  function onLogout() {
    const current = readSession()
    clearSession()
    setSession(null)
    navigate('/login', { replace: true })
    if (current?.refreshToken) {
      logoutRequest(current.refreshToken).catch(() => {
        /* сессия уже удалена локально */
      })
    }
  }

  async function onCreateLead(event) {
    event.preventDefault()
    if (leadSaving) return

    const name = leadName.trim()
    const phone = leadPhone.trim()
    if (name.length < 2) {
      setLeadError('Укажите имя — минимум 2 символа.')
      return
    }
    if (phone.replace(/\D/g, '').length < 9) {
      setLeadError('Телефон должен содержать 9–15 цифр.')
      return
    }

    setLeadSaving(true)
    setLeadError('')
    setNotice('')
    try {
      const created = await authorizedRequest((token) => createManagerLead(token, { name, phone }))
      setLeads((current) => [created, ...(current ?? [])])
      setLeadName('')
      setLeadPhone('')
      setNotice(`Лид «${created.name}» добавлен в базу.`)
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true })
        return
      }
      setLeadError(err.message)
    } finally {
      setLeadSaving(false)
    }
  }

  async function onContact(application) {
    if (busyId) return
    setBusyId(application.id)
    setNotice('')
    setError('')
    try {
      const updated = await authorizedRequest((token) =>
        updateManagerApplication(token, application.id, { status: 'REVIEWING' }),
      )
      setApplications((current) => (current ?? []).map((item) => (item.id === updated.id ? updated : item)))
      setNotice(`По заявке «${updated.name}» отмечен контакт с заявителем.`)
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true })
        return
      }
      setError(err.message)
    } finally {
      setBusyId(null)
    }
  }

  async function openEnroll(application) {
    setEnrollTarget(application)
    setEnrollError('')
    setEnrollResult(null)
    setEnrollCourse('')

    if (courses.length > 0) return
    try {
      const data = await authorizedRequest((token) => fetchManagerEnrollmentCourses(token))
      setCourses(data.items ?? [])
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true })
        return
      }
      setEnrollError(err.message)
    }
  }

  async function onEnroll(event) {
    event.preventDefault()
    if (!enrollTarget || enrollSaving) return
    if (!enrollCourse) {
      setEnrollError('Выберите курс.')
      return
    }

    setEnrollSaving(true)
    setEnrollError('')
    try {
      const result = await authorizedRequest((token) =>
        enrollManagerApplication(token, enrollTarget.id, { courseId: enrollCourse }),
      )
      setEnrollResult(result)
      setApplications((current) =>
        (current ?? []).map((item) => (item.id === enrollTarget.id ? { ...item, status: 'ACCEPTED' } : item)),
      )
      setEnrollTarget(null)
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true })
        return
      }
      setEnrollError(err.message)
    } finally {
      setEnrollSaving(false)
    }
  }

  async function loadTickets(status) {
    setTicketFilter(status)
    try {
      const data = await authorizedRequest((token) => fetchManagerTickets(token, { status }))
      setTickets(data.items ?? [])
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true })
        return
      }
      setError(err.message)
    }
  }

  async function onCloseTicket(ticket) {
    if (busyId) return
    setBusyId(ticket.id)
    try {
      const updated = await authorizedRequest((token) =>
        updateManagerTicket(token, ticket.id, { status: 'CLOSED' }),
      )
      setTickets((current) =>
        ticketFilter === 'ALL'
          ? (current ?? []).map((item) => (item.id === updated.id ? updated : item))
          : (current ?? []).filter((item) => item.id !== updated.id),
      )
      setNotice(`Обращение «${updated.subject}» закрыто.`)
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true })
        return
      }
      setError(err.message)
    } finally {
      setBusyId(null)
    }
  }

  async function onIssue(order) {
    if (busyId) return
    setBusyId(order.id)
    setNotice('')
    try {
      await authorizedRequest((token) => issueManagerShopOrder(token, order.id))
      setOrders((current) => (current ?? []).filter((item) => item.id !== order.id))
      setNotice(`Награда «${order.product.title}» отмечена как выданная.`)
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true })
        return
      }
      setError(err.message)
    } finally {
      setBusyId(null)
    }
  }

  if (!session) return null

  const role = session.user?.role
  if (role !== 'MANAGER' && role !== 'ADMIN') {
    return (
      <main id="main" className="account-page">
        <div className="container">
          <h1>Кабинет менеджера</h1>
          <p className="form-error account-error" role="alert">
            Раздел доступен менеджеру. Войдите под учётной записью менеджера.
          </p>
          <div className="account-actions">
            <Link className="button" to="/account">
              В личный кабинет
            </Link>
            <Link className="button button-outline" to="/login?role=manager">
              Сменить аккаунт
            </Link>
          </div>
        </div>
      </main>
    )
  }

  return (
    <main id="main" className="account-page manager-page">
      <div className="container">
        <header className="student-head">
          <div>
            <p className="eyebrow">Кабинет менеджера</p>
            <h1>Клиенты, заявки и награды</h1>
            <p className="muted">Ведите базу лидов, обрабатывайте заявки с лендинга и выдавайте награды.</p>
          </div>
          <div className="account-actions">
            <Link className="button button-outline" to="/account">
              Личный кабинет
            </Link>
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
        {notice ? <p className="login-notice account-error">{notice}</p> : null}

        <section className="card manager-block" aria-labelledby="manager-crm-title">
          <div className="student-section-head">
            <h2 id="manager-crm-title">
              <Icon name="folder" className="login-role-icon" /> CRM и база лидов
            </h2>
            {leads ? <span className="muted">Всего: {leads.length}</span> : null}
          </div>

          <form className="form manager-lead-form" onSubmit={onCreateLead} noValidate>
            <label className="field">
              <span>Имя</span>
              <input
                name="leadName"
                value={leadName}
                onChange={(event) => setLeadName(event.target.value)}
                placeholder="Как обращаться"
                maxLength={80}
                required
                disabled={leadSaving}
              />
            </label>
            <label className="field">
              <span>Телефон</span>
              <input
                name="leadPhone"
                value={leadPhone}
                onChange={(event) => setLeadPhone(event.target.value)}
                placeholder="+996 700 000 000"
                inputMode="tel"
                maxLength={24}
                required
                disabled={leadSaving}
              />
            </label>
            <button type="submit" className="button" disabled={leadSaving}>
              {leadSaving ? 'Сохраняем…' : 'Добавить лид'}
            </button>
          </form>
          {leadError ? (
            <p className="form-error" role="alert">
              {leadError}
            </p>
          ) : null}

          {!leads ? (
            <p className="muted account-loading">Загружаем лиды…</p>
          ) : leads.length === 0 ? (
            <p className="muted">Лидов пока нет — добавьте первого в форме выше.</p>
          ) : (
            <div className="manager-table-wrap">
              <table className="manager-table">
                <thead>
                  <tr>
                    <th scope="col">Имя</th>
                    <th scope="col">Телефон</th>
                    <th scope="col">Аудитория</th>
                    <th scope="col">Статус</th>
                    <th scope="col">Создан</th>
                  </tr>
                </thead>
                <tbody>
                  {leads.map((lead) => (
                    <tr key={lead.id}>
                      <td>{lead.name}</td>
                      <td>{lead.phone}</td>
                      <td>{LEAD_AUDIENCE_LABELS[lead.audience] ?? lead.audience}</td>
                      <td>
                        <span className={`manager-badge manager-badge-${lead.status.toLowerCase()}`}>
                          {LEAD_STATUS_LABELS[lead.status] ?? lead.status}
                        </span>
                      </td>
                      <td>{formatDate(lead.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card manager-block" aria-labelledby="manager-applications-title">
          <div className="student-section-head">
            <h2 id="manager-applications-title">
              <Icon name="check" className="login-role-icon" /> Обработка входящих заявок
            </h2>
            {applications ? <span className="muted">Всего: {applications.length}</span> : null}
          </div>

          {enrollTarget ? (
            <form className="manager-enroll" onSubmit={onEnroll}>
              <p className="muted">
                Зачисление заявки «{enrollTarget.name}» ({enrollTarget.type === 'STUDY' ? 'учёба' : 'работа'}).
              </p>
              <label className="field">
                <span>Курс</span>
                <select value={enrollCourse} onChange={(event) => setEnrollCourse(event.target.value)} required>
                  <option value="">Выберите курс</option>
                  {courses.map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.title} · {LEVEL_LABELS[course.level] ?? course.level}
                    </option>
                  ))}
                </select>
              </label>
              {enrollError ? (
                <p className="form-error" role="alert">
                  {enrollError}
                </p>
              ) : null}
              <div className="teacher-form-actions">
                <button type="submit" className="button" disabled={enrollSaving}>
                  {enrollSaving ? 'Зачисляем…' : 'Зачислить'}
                </button>
                <button
                  type="button"
                  className="button button-outline"
                  onClick={() => setEnrollTarget(null)}
                  disabled={enrollSaving}
                >
                  Отмена
                </button>
              </div>
            </form>
          ) : null}

          {enrollResult ? (
            <div className="manager-result">
              <p>
                <strong>{enrollResult.student.name}</strong> зачислен на курс «{enrollResult.course.title}».
              </p>
              {enrollResult.student.accountCreated ? (
                <p className="muted">
                  Аккаунт создан: {enrollResult.student.email} · телефон {enrollResult.student.phone} · временный
                  пароль <code>{enrollResult.student.tempPassword}</code>. Передайте его ученику — пароль
                  показывается один раз.
                </p>
              ) : (
                <p className="muted">У ученика уже был аккаунт — вход прежний, курс добавлен в кабинет.</p>
              )}
              <button type="button" className="button button-outline" onClick={() => setEnrollResult(null)}>
                Понятно
              </button>
            </div>
          ) : null}

          {!applications ? (
            <p className="muted account-loading">Загружаем заявки…</p>
          ) : applications.length === 0 ? (
            <p className="muted">Новых заявок с лендинга нет.</p>
          ) : (
            <div className="manager-table-wrap">
              <table className="manager-table">
                <thead>
                  <tr>
                    <th scope="col">Тип</th>
                    <th scope="col">Заявитель</th>
                    <th scope="col">Контакты</th>
                    <th scope="col">Роль</th>
                    <th scope="col">Статус</th>
                    <th scope="col">Действия</th>
                  </tr>
                </thead>
                <tbody>
                  {applications.map((application) => (
                    <tr key={application.id}>
                      <td>
                        <span className="manager-badge">
                          {application.type === 'STUDY' ? 'Учёба' : 'Работа'}
                        </span>
                      </td>
                      <td>{application.name}</td>
                      <td>
                        <div className="manager-contacts">
                          <span>{application.phone}</span>
                          {application.email ? <span className="muted">{application.email}</span> : null}
                        </div>
                      </td>
                      <td>{application.role}</td>
                      <td>
                        <span className={`manager-badge manager-badge-${application.status.toLowerCase()}`}>
                          {APPLICATION_STATUS_LABELS[application.status] ?? application.status}
                        </span>
                      </td>
                      <td>
                        <div className="manager-actions">
                          <button
                            type="button"
                            className="button button-outline manager-small"
                            onClick={() => onContact(application)}
                            disabled={busyId === application.id || application.status === 'REJECTED'}
                          >
                            Связаться
                          </button>
                          {application.type === 'STUDY' ? (
                            <button
                              type="button"
                              className="button manager-small"
                              onClick={() => openEnroll(application)}
                              disabled={application.status === 'ACCEPTED' || application.status === 'REJECTED'}
                            >
                              Зачислить на курс
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card manager-block" aria-labelledby="manager-tickets-title">
          <div className="student-section-head">
            <h2 id="manager-tickets-title">
              <Icon name="chat" className="login-role-icon" /> Тикеты поддержки
            </h2>
            <div className="manager-filter">
              {['OPEN', 'IN_PROGRESS', 'ALL'].map((status) => (
                <button
                  key={status}
                  type="button"
                  className={ticketFilter === status ? 'parent-child parent-child-active' : 'parent-child'}
                  onClick={() => loadTickets(status)}
                >
                  {status === 'ALL' ? 'Все' : TICKET_STATUS_LABELS[status]}
                </button>
              ))}
            </div>
          </div>

          {!tickets ? (
            <p className="muted account-loading">Загружаем обращения…</p>
          ) : tickets.length === 0 ? (
            <p className="muted">Обращений нет.</p>
          ) : (
            <ul className="manager-tickets">
              {tickets.map((ticket) => (
                <li key={ticket.id}>
                  <div className="manager-ticket-head">
                    <strong>{ticket.subject}</strong>
                    <span className={`manager-badge manager-badge-${ticket.status.toLowerCase()}`}>
                      {TICKET_STATUS_LABELS[ticket.status] ?? ticket.status}
                    </span>
                  </div>
                  <p className="muted">{ticket.message}</p>
                  <div className="manager-ticket-meta">
                    <span className="muted">
                      {ticket.student.name} · {ticket.student.email} · {formatDate(ticket.createdAt)}
                    </span>
                    {ticket.status !== 'CLOSED' ? (
                      <button
                        type="button"
                        className="button button-outline manager-small"
                        onClick={() => onCloseTicket(ticket)}
                        disabled={busyId === ticket.id}
                      >
                        Закрыть
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card manager-block" aria-labelledby="manager-orders-title">
          <div className="student-section-head">
            <h2 id="manager-orders-title">
              <Icon name="box" className="login-role-icon" /> Выдача заказов магазина
            </h2>
            {orders ? <span className="muted">К выдаче: {orders.length}</span> : null}
          </div>

          {!orders ? (
            <p className="muted account-loading">Загружаем заказы…</p>
          ) : orders.length === 0 ? (
            <p className="muted">Новых заказов нет.</p>
          ) : (
            <div className="manager-table-wrap">
              <table className="manager-table">
                <thead>
                  <tr>
                    <th scope="col">Награда</th>
                    <th scope="col">Ученик</th>
                    <th scope="col">Цена</th>
                    <th scope="col">Дата</th>
                    <th scope="col">Действия</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((order) => (
                    <tr key={order.id}>
                      <td>{order.product.title}</td>
                      <td>
                        <div className="manager-contacts">
                          <span>{order.student.name}</span>
                          <span className="muted">{order.student.email}</span>
                        </div>
                      </td>
                      <td>{order.product.priceCoins} IT Coins</td>
                      <td>{formatDate(order.createdAt)}</td>
                      <td>
                        <button
                          type="button"
                          className="button manager-small"
                          onClick={() => onIssue(order)}
                          disabled={busyId === order.id}
                          title={ORDER_STATUS_LABELS[order.status]}
                        >
                          Выдано
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  )
}
