import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { fetchStudentDashboard, logout as logoutRequest } from '../api.js'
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

const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function formatDate(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : dateFormat.format(date)
}

/**
 * Кабинет ученика: баланс IT Coins, мои курсы с прогрессом и доступные тесты.
 * Данные считает сервер (GET /student/dashboard) — прогресс и баланс не
 * вычисляются на клиенте.
 */
export function StudentPage() {
  const navigate = useNavigate()
  const [session, setSession] = useState(readSession)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!readSession()) {
      navigate('/login', { replace: true })
      return undefined
    }

    let alive = true
    authorizedRequest((token) => fetchStudentDashboard(token))
      .then((payload) => {
        if (alive) setData(payload)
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

  const profile = data?.profile ?? session.user
  const name = [profile.firstName, profile.lastName].filter(Boolean).join(' ') || profile.email
  const courses = data?.courses ?? []
  const tests = data?.tests ?? []
  const stats = data?.stats

  const continueCourse =
    courses
      .filter((course) => course.status !== 'COMPLETED' && course.nextLesson)
      .sort((a, b) => b.progress - a.progress)[0] ?? null

  return (
    <main id="main" className="account-page student-page">
      <div className="container">
        <header className="student-head">
          <div>
            <p className="eyebrow">Кабинет ученика</p>
            <h1>Привет, {name}!</h1>
            <p className="muted">
              Продолжайте обучение, проходите тесты и обменивайте IT Coins на награды.
            </p>
          </div>
          <div className="account-actions">
            <Link className="button button-outline" to="/student/shop">
              <Icon name="shelf" className="login-role-icon" /> Магазин наград
            </Link>
            <button type="button" className="button" onClick={onLogout}>
              Выйти
            </button>
          </div>
        </header>

        {error ? (
          <div className="account-error">
            <p className="form-error" role="alert">
              {error}
            </p>
            {error.includes('Роль') ? (
              <Link className="button button-outline" to="/account">
                Открыть общий кабинет
              </Link>
            ) : null}
          </div>
        ) : null}

        {!data && !error ? <p className="muted account-loading">Загружаем кабинет…</p> : null}

        {data ? (
          <>
            <section className="student-stats" aria-label="Сводка обучения">
              <article className="card student-stat">
                <span className="student-stat-label">Общий прогресс</span>
                <strong className="student-stat-value">{stats?.overallProgress ?? 0}%</strong>
                <span className="muted">
                  {stats?.completedLessons ?? 0} из {stats?.totalLessons ?? 0} уроков
                </span>
              </article>
              <article className="card student-stat">
                <span className="student-stat-label">Активные курсы</span>
                <strong className="student-stat-value">{stats?.activeCourses ?? 0}</strong>
                <span className="muted">
                  {stats?.completedCourses ? `${stats.completedCourses} завершено` : 'В процессе обучения'}
                </span>
              </article>
              <article className="card student-stat">
                <span className="student-stat-label">Доступные тесты</span>
                <strong className="student-stat-value">{tests.length}</strong>
                <span className="muted">Проверка знаний по вашим курсам</span>
              </article>
            </section>

            <div className="student-top">
              <article className="card student-coins">
                <div className="student-coins-head">
                  <h2>IT Coins</h2>
                  <span className="student-coin-icon" aria-hidden="true">
                    <Icon name="coin" />
                  </span>
                </div>
                <p className="account-balance">{data.coins.balance}</p>
                <p className="muted">Всего заработано: {data.coins.earned} IT Coins</p>

                {data.coins.history.length > 0 ? (
                  <ul className="student-history">
                    {data.coins.history.map((item) => (
                      <li key={item.id}>
                        <div>
                          <strong>{item.reason}</strong>
                          <span className="muted">
                            {COIN_SOURCE_LABELS[item.sourceType] ?? item.sourceType} · {formatDate(item.createdAt)}
                          </span>
                        </div>
                        <span className={item.amount >= 0 ? 'student-coin-plus' : 'student-coin-minus'}>
                          {item.amount >= 0 ? '+' : ''}
                          {item.amount}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">История появится после первого завершённого урока или теста.</p>
                )}

                <Link className="button" to="/student/shop">
                  Магазин наград
                </Link>
              </article>

              <article className="card student-continue">
                <h2>{continueCourse ? 'Продолжить обучение' : 'Всё пройдено'}</h2>
                {continueCourse ? (
                  <>
                    <span className="student-continue-course">{continueCourse.title}</span>
                    <p className="muted">
                      {continueCourse.nextLesson.moduleTitle}: {continueCourse.nextLesson.title}
                    </p>
                    <div className="student-progress" aria-hidden="true">
                      <span style={{ width: `${continueCourse.progress}%` }} />
                    </div>
                    <p className="muted">
                      {continueCourse.completedLessons} из {continueCourse.lessonsCount} уроков ·{' '}
                      {continueCourse.progress}%
                    </p>
                    <Link
                      className="button button-accent"
                      to={`/student/lessons/${continueCourse.nextLesson.id}`}
                    >
                      Перейти к уроку
                    </Link>
                  </>
                ) : (
                  <p className="muted">
                    Активных курсов нет. Откройте программу, чтобы повторить материалы или начать новый курс.
                  </p>
                )}

                {data.nextClass ? (
                  <div className="student-next-class">
                    <span className="student-stat-label">Ближайшее занятие</span>
                    <strong>{data.nextClass.title}</strong>
                    <span className="muted">{formatDate(data.nextClass.startsAt)}</span>
                  </div>
                ) : null}
              </article>
            </div>

            <section className="student-section" aria-labelledby="student-courses-title">
              <div className="student-section-head">
                <h2 id="student-courses-title">Мои курсы</h2>
                <span className="muted">{courses.length} шт.</span>
              </div>

              {courses.length === 0 ? (
                <p className="muted">Вы пока не записаны ни на один курс. Курсы появятся после зачисления.</p>
              ) : (
                <div className="student-course-grid">
                  {courses.map((course) => (
                    <article className="card student-course" key={course.id}>
                      <div className="student-course-head">
                        <span className="student-course-icon" aria-hidden="true">
                          {course.category?.icon ?? <Icon name="book" />}
                        </span>
                        <div>
                          <h3>
                            <Link to={course.nextLesson ? `/student/lessons/${course.nextLesson.id}` : `/student/courses/${course.id}`}>
                              {course.title}
                            </Link>
                          </h3>
                          <span className="muted">
                            {course.teacher} · {LEVEL_LABELS[course.level] ?? course.level}
                          </span>
                        </div>
                      </div>

                      <p className="student-course-desc">{course.description}</p>

                      <div className="student-progress" aria-hidden="true">
                        <span style={{ width: `${Math.min(100, Math.max(0, course.progress))}%` }} />
                      </div>
                      <div className="student-course-meta">
                        <span>
                          {course.completedLessons} из {course.lessonsCount} уроков
                        </span>
                        <strong>{course.progress}%</strong>
                      </div>

                      <div className="student-course-actions">
                        {course.nextLesson ? (
                          <Link className="button" to={`/student/lessons/${course.nextLesson.id}`}>
                            Продолжить
                          </Link>
                        ) : (
                          <span className="student-done">
                            <Icon name="check" /> Курс пройден
                          </span>
                        )}
                        <Link className="button button-outline" to={`/student/courses/${course.id}`}>
                          Программа
                        </Link>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>

            <section className="student-section" aria-labelledby="student-tests-title">
              <div className="student-section-head">
                <h2 id="student-tests-title">Доступные тесты</h2>
                <span className="muted">{tests.length} шт.</span>
              </div>

              {tests.length === 0 ? (
                <p className="muted">Пока нет опубликованных тестов по вашим курсам.</p>
              ) : (
                <div className="student-test-grid">
                  {tests.map((test) => {
                    const attemptsLeft = Math.max(test.attemptsAllowed - test.myAttempts, 0)
                    const exhausted = !test.hasActiveAttempt && attemptsLeft === 0
                    return (
                      <article className="card student-test" key={test.id}>
                        <div className="student-test-head">
                          <span className="student-test-icon" aria-hidden="true">
                            <Icon name="quiz" />
                          </span>
                          <div>
                            <h3>{test.title}</h3>
                            <span className="muted">{test.course.title}</span>
                          </div>
                          {test.myAttempts > 0 ? (
                            <span className="student-test-score">Лучший: {test.bestScore}%</span>
                          ) : null}
                        </div>

                        {test.description ? <p className="muted">{test.description}</p> : null}

                        <ul className="student-test-meta">
                          <li>{test.questionsCount} вопросов</li>
                          <li>{test.timeLimitMinutes} минут</li>
                          <li>Порог {test.passingScore}%</li>
                          <li>
                            {test.hasActiveAttempt
                              ? 'Попытка уже начата'
                              : `Осталось попыток: ${attemptsLeft} из ${test.attemptsAllowed}`}
                          </li>
                        </ul>

                        {exhausted ? (
                          <span className="button button-outline student-button-disabled">Попытки закончились</span>
                        ) : (
                          <Link className="button" to={`/student/tests/${test.id}`}>
                            {test.hasActiveAttempt ? 'Продолжить тест' : test.myAttempts > 0 ? 'Пройти заново' : 'Начать тест'}
                          </Link>
                        )}
                      </article>
                    )
                  })}
                </div>
              )}
            </section>
          </>
        ) : null}
      </div>
    </main>
  )
}
