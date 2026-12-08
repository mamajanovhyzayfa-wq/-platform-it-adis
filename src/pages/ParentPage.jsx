import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { fetchParentDashboard, logout as logoutRequest } from '../api.js'
import { authorizedRequest } from '../auth.js'
import { clearSession, readSession } from '../session.js'
import { Icon } from '../components/ui.jsx'

const LEVEL_LABELS = {
  BEGINNER: 'Начальный',
  INTERMEDIATE: 'Средний',
  ADVANCED: 'Продвинутый',
}

const COIN_SOURCE_LABELS = {
  LESSON: 'Урок',
  TEST: 'Тест',
  HOMEWORK: 'Домашнее задание',
  ATTENDANCE: 'Занятие',
  ACHIEVEMENT: 'Достижение',
  SHOP: 'Магазин наград',
  MANUAL: 'Начисление',
}

const RELATION_LABELS = {
  MOTHER: 'мама',
  FATHER: 'папа',
  GUARDIAN: 'представитель',
  OTHER: 'представитель',
}

const dateTimeFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

function formatDateTime(value) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : dateTimeFormat.format(date)
}

function percent(value) {
  return `${Math.min(100, Math.max(0, Math.round(value ?? 0)))}%`
}

/**
 * Кабинет родителя: успеваемость, посещаемость, отчёты и баланс IT Coins ребёнка.
 *
 * Данные приходят из GET /parent/dashboard: сервер сам определяет детей по
 * связи родителя и возвращает только их показатели.
 */
export function ParentPage() {
  const navigate = useNavigate()
  const [session, setSession] = useState(readSession)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [activeId, setActiveId] = useState(null)

  useEffect(() => {
    if (!readSession()) {
      navigate('/login', { replace: true })
      return undefined
    }

    let alive = true
    authorizedRequest((token) => fetchParentDashboard(token))
      .then((payload) => {
        if (!alive) return
        setData(payload)
        setActiveId(payload.children?.[0]?.id ?? null)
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

  if (!session) return null

  const role = session.user?.role
  if (role !== 'PARENT') {
    return (
      <main id="main" className="account-page">
        <div className="container">
          <h1>Кабинет родителя</h1>
          <p className="form-error account-error" role="alert">
            Раздел доступен родителю. Войдите под учётной записью родителя.
          </p>
          <div className="account-actions">
            <Link className="button" to="/account">
              В личный кабинет
            </Link>
            <Link className="button button-outline" to="/login?role=parent">
              Сменить аккаунт
            </Link>
          </div>
        </div>
      </main>
    )
  }

  const children = data?.children ?? []
  const child = children.find((item) => item.id === activeId) ?? children[0] ?? null

  return (
    <main id="main" className="account-page parent-page">
      <div className="container">
        <header className="student-head">
          <div>
            <p className="eyebrow">Кабинет родителя</p>
            <h1>{data?.parent?.name ?? session.user.firstName}</h1>
            <p className="muted">
              Успеваемость, посещаемость, отчёты и баланс IT Coins — только по вашим детям.
            </p>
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

        {!data && !error ? <p className="muted account-loading">Загружаем кабинет…</p> : null}

        {data && children.length === 0 ? (
          <article className="card teacher-empty">
            <h3>Дети пока не привязаны</h3>
            <p className="muted">
              Кабинет показывает данные после того, как администратор свяжет вашу учётную запись с учеником.
            </p>
          </article>
        ) : null}

        {children.length > 1 ? (
          <div className="parent-children" role="tablist" aria-label="Выбор ребёнка">
            {children.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={item.id === child?.id}
                className={item.id === child?.id ? 'parent-child parent-child-active' : 'parent-child'}
                onClick={() => setActiveId(item.id)}
              >
                {item.name}
              </button>
            ))}
          </div>
        ) : null}

        {child ? (
          <>
            <section className="student-stats" aria-label="Кратко об учёбе ребёнка">
              <article className="card student-stat">
                <span className="student-stat-label">Средний прогресс</span>
                <strong className="student-stat-value">{percent(child.academic.overallProgress)}</strong>
                <span className="muted">
                  {child.academic.completedLessons} из {child.academic.totalLessons} уроков
                </span>
              </article>
              <article className="card student-stat">
                <span className="student-stat-label">Посещаемость</span>
                <strong className="student-stat-value">{percent(child.attendance.rate)}</strong>
                <span className="muted">
                  {child.attendance.attended} из {child.attendance.total} занятий
                </span>
              </article>
              <article className="card student-stat">
                <span className="student-stat-label">Баланс IT Coins</span>
                <strong className="student-stat-value">{child.coins.balance}</strong>
                <span className="muted">Заработано {child.coins.earned}</span>
              </article>
            </section>

            <div className="parent-child-card card">
              <div>
                <h2>{child.name}</h2>
                <p className="muted">
                  {[
                    child.gradeLevel ? `${child.gradeLevel} класс` : null,
                    child.schoolName,
                    RELATION_LABELS[child.relation] ?? null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <span className={child.verified ? 'parent-badge parent-badge-ok' : 'parent-badge'}>
                {child.verified ? 'Связь подтверждена' : 'Связь не подтверждена'}
              </span>
            </div>

            <div className="parent-grid">
              <section className="card parent-block" aria-labelledby="parent-academic-title">
                <div className="student-section-head">
                  <h2 id="parent-academic-title">
                    <Icon name="chart" className="login-role-icon" /> Прозрачная успеваемость
                  </h2>
                </div>

                {child.academic.courses.length === 0 ? (
                  <p className="muted">Ребёнок пока не записан на курсы.</p>
                ) : (
                  <ul className="parent-courses">
                    {child.academic.courses.map((course) => (
                      <li key={course.id}>
                        <div className="parent-course-head">
                          <strong>{course.title}</strong>
                          <span className="muted">{LEVEL_LABELS[course.level] ?? course.level}</span>
                        </div>
                        <div className="student-progress" aria-hidden="true">
                          <span style={{ width: `${Math.min(100, Math.max(0, course.progress))}%` }} />
                        </div>
                        <div className="parent-course-meta">
                          <span className="muted">
                            {course.completedLessons} из {course.lessonsCount} уроков · {course.teacher}
                          </span>
                          <strong>{course.progress}%</strong>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                <h3 className="parent-subtitle">Оценки за домашние задания</h3>
                {child.academic.grades.length === 0 ? (
                  <p className="muted">Проверенных работ пока нет.</p>
                ) : (
                  <ul className="parent-grades">
                    {child.academic.grades.slice(0, 5).map((grade) => (
                      <li key={grade.id}>
                        <div>
                          <strong>{grade.title}</strong>
                          <span className="muted">
                            {grade.course} · {formatDateTime(grade.reviewedAt ?? grade.submittedAt)}
                          </span>
                        </div>
                        <span className="parent-score">
                          {grade.score}/{grade.maxScore}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                <h3 className="parent-subtitle">Результаты тестов</h3>
                {child.academic.tests.length === 0 ? (
                  <p className="muted">Пройденных тестов пока нет.</p>
                ) : (
                  <ul className="parent-grades">
                    {child.academic.tests.slice(0, 3).map((test) => (
                      <li key={test.id}>
                        <div>
                          <strong>{test.title}</strong>
                          <span className="muted">
                            {test.course} · порог {test.passingScore}%
                          </span>
                        </div>
                        <span className={test.passed ? 'parent-score parent-score-ok' : 'parent-score parent-score-low'}>
                          {test.score}%
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="card parent-block" aria-labelledby="parent-attendance-title">
                <div className="student-section-head">
                  <h2 id="parent-attendance-title">
                    <Icon name="calendar" className="login-role-icon" /> Посещаемость
                  </h2>
                  <span className="muted">{percent(child.attendance.rate)}</span>
                </div>

                <div className="parent-attendance-summary">
                  <div>
                    <span className="student-stat-label">Посещено</span>
                    <strong>{child.attendance.attended}</strong>
                  </div>
                  <div>
                    <span className="student-stat-label">Пропущено</span>
                    <strong>{child.attendance.missed}</strong>
                  </div>
                  <div>
                    <span className="student-stat-label">Всего занятий</span>
                    <strong>{child.attendance.total}</strong>
                  </div>
                </div>

                <h3 className="parent-subtitle">Последние занятия</h3>
                {child.attendance.items.length === 0 ? (
                  <p className="muted">Записей о посещении ещё нет.</p>
                ) : (
                  <ul className="parent-attendance">
                    {child.attendance.items.map((item) => (
                      <li key={item.id}>
                        <div>
                          <strong>{item.title}</strong>
                          <span className="muted">
                            {item.course} · {formatDateTime(item.startsAt)}
                          </span>
                        </div>
                        <span className="parent-attendance-time">
                          {item.minutes > 0 ? `${item.minutes} мин` : formatDateTime(item.joinedAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="card parent-block" aria-labelledby="parent-reports-title">
                <div className="student-section-head">
                  <h2 id="parent-reports-title">
                    <Icon name="shelf" className="login-role-icon" /> Отчёты
                  </h2>
                  <span className="muted">за 3 месяца</span>
                </div>

                <ul className="parent-reports">
                  {child.reports.map((report) => (
                    <li key={report.month}>
                      <div className="parent-report-head">
                        <strong>{report.label}</strong>
                        {report.current ? <span className="parent-badge parent-badge-ok">текущий</span> : null}
                      </div>
                      <dl className="parent-report-metrics">
                        <div>
                          <dt>Уроков пройдено</dt>
                          <dd>{report.lessonsCompleted}</dd>
                        </div>
                        <div>
                          <dt>Работ сдано</dt>
                          <dd>
                            {report.homeworkSubmitted}
                            {report.homeworkReviewed > 0 ? ` · проверено ${report.homeworkReviewed}` : ''}
                          </dd>
                        </div>
                        <div>
                          <dt>Средний балл</dt>
                          <dd>{report.homeworkReviewed > 0 ? `${report.avgHomeworkScore}%` : '—'}</dd>
                        </div>
                        <div>
                          <dt>Тестов пройдено</dt>
                          <dd>
                            {report.testsTaken}
                            {report.testsTaken > 0 ? ` · средний ${report.avgTestScore}%` : ''}
                          </dd>
                        </div>
                        <div>
                          <dt>Занятий посещено</dt>
                          <dd>{report.attended}</dd>
                        </div>
                        <div>
                          <dt>Просрочено сейчас</dt>
                          <dd className={report.overdue > 0 ? 'parent-overdue' : undefined}>{report.overdue}</dd>
                        </div>
                      </dl>
                    </li>
                  ))}
                </ul>
              </section>

              <section className="card parent-block" aria-labelledby="parent-coins-title">
                <div className="student-section-head">
                  <h2 id="parent-coins-title">
                    <Icon name="coin" className="login-role-icon" /> Баланс ребенка
                  </h2>
                  <span className="muted">{child.coins.balance} IT Coins</span>
                </div>

                <div className="parent-coins">
                  <div>
                    <span className="student-stat-label">Начислено</span>
                    <strong className="parent-coin-plus">+{child.coins.earned}</strong>
                  </div>
                  <div>
                    <span className="student-stat-label">Потрачено</span>
                    <strong className="parent-coin-minus">−{child.coins.spent}</strong>
                  </div>
                </div>

                {child.coins.history.length === 0 ? (
                  <p className="muted">Движений IT Coins пока нет.</p>
                ) : (
                  <ul className="student-history">
                    {child.coins.history.map((item) => (
                      <li key={item.id}>
                        <div>
                          <strong>{item.reason}</strong>
                          <span className="muted">
                            {COIN_SOURCE_LABELS[item.sourceType] ?? item.sourceType} ·{' '}
                            {formatDateTime(item.createdAt)}
                          </span>
                        </div>
                        <span className={item.amount >= 0 ? 'student-coin-plus' : 'student-coin-minus'}>
                          {item.amount >= 0 ? '+' : ''}
                          {item.amount}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                <p className="muted parent-note">
                  IT Coins начисляются за учёбу и тратятся в магазине наград — это не деньги и не оценки.
                </p>
              </section>
            </div>
          </>
        ) : null}
      </div>
    </main>
  )
}
