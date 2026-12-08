import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  createTeacherCourse,
  createTeacherLesson,
  fetchTeacherCourses,
  fetchTeacherSubmission,
  fetchTeacherSubmissions,
  logout as logoutRequest,
  reviewTeacherSubmission,
} from '../api.js'
import { authorizedRequest } from '../auth.js'
import { clearSession, readSession } from '../session.js'
import { Icon } from '../components/ui.jsx'

const LEVEL_LABELS = {
  BEGINNER: 'Начальный',
  INTERMEDIATE: 'Средний',
  ADVANCED: 'Продвинутый',
}

const STATUS_LABELS = {
  DRAFT: 'Черновик',
  ACTIVE: 'Опубликован',
  ARCHIVED: 'В архиве',
}

const SUBMISSION_STATUS_LABELS = {
  SUBMITTED: 'На проверке',
  REVIEWED: 'Проверено',
  RETURNED: 'На доработке',
}

const SUBMISSION_FILTERS = [
  { value: 'PENDING', label: 'На проверке' },
  { value: 'RETURNED', label: 'На доработке' },
  { value: 'REVIEWED', label: 'Проверенные' },
  { value: 'ALL', label: 'Все' },
]

const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
const dateTimeFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

function formatDate(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : dateFormat.format(date)
}

function formatDateTime(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : dateTimeFormat.format(date)
}

/**
 * Кабинет преподавателя: список своих курсов и создание нового.
 *
 * Курсы читаются из GET /teacher/courses (только свои — фильтр на сервере),
 * новый курс сохраняется через POST /teacher/courses черновиком и сразу
 * появляется в списке. После создания его можно наполнить модулями и уроками.
 */
export function TeacherPage() {
  const navigate = useNavigate()
  const [session, setSession] = useState(readSession)
  const [courses, setCourses] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [formOpen, setFormOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')

  const [filter, setFilter] = useState('PENDING')
  const [submissions, setSubmissions] = useState(null)
  const [submissionsError, setSubmissionsError] = useState('')
  const [openedId, setOpenedId] = useState(null)
  const [opened, setOpened] = useState(null)
  const [openedLoading, setOpenedLoading] = useState(false)
  const [openedError, setOpenedError] = useState('')
  const [reviewScore, setReviewScore] = useState('')
  const [reviewComment, setReviewComment] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const [reviewError, setReviewError] = useState('')

  const [lessonOpen, setLessonOpen] = useState(false)
  const [lessonCourseId, setLessonCourseId] = useState('')
  const [lessonModuleId, setLessonModuleId] = useState('')
  const [lessonTitle, setLessonTitle] = useState('')
  const [lessonContent, setLessonContent] = useState('')
  const [lessonCreateConference, setLessonCreateConference] = useState(false)
  const [lessonSaving, setLessonSaving] = useState(false)
  const [lessonError, setLessonError] = useState('')

  useEffect(() => {
    if (!readSession()) return undefined

    let alive = true
    setSubmissionsError('')
    setSubmissions(null)
    authorizedRequest((token) => fetchTeacherSubmissions(token, { status: filter }))
      .then((payload) => {
        if (alive) setSubmissions(payload.items ?? [])
      })
      .catch((err) => {
        if (!alive) return
        if (err.status === 401) {
          navigate('/login', { replace: true })
          return
        }
        setSubmissionsError(err.message)
      })

    return () => {
      alive = false
    }
  }, [filter, navigate])

  useEffect(() => {
    if (!readSession()) {
      navigate('/login', { replace: true })
      return undefined
    }

    let alive = true
    authorizedRequest((token) => fetchTeacherCourses(token))
      .then((payload) => {
        if (alive) setCourses(payload.items ?? [])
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

  async function onCreate(event) {
    event.preventDefault()
    if (saving) return

    const trimmedTitle = title.trim()
    const trimmedDescription = description.trim()
    if (trimmedTitle.length < 3) {
      setFormError('Название должно быть не короче 3 символов.')
      return
    }
    if (trimmedDescription.length < 10) {
      setFormError('Описание должно быть не короче 10 символов.')
      return
    }

    setSaving(true)
    setFormError('')
    setNotice('')
    try {
      const created = await authorizedRequest((token) =>
        createTeacherCourse(token, { title: trimmedTitle, description: trimmedDescription }),
      )
      setCourses((current) => [created, ...(current ?? [])])
      setTitle('')
      setDescription('')
      setFormOpen(false)
      setNotice(`Курс «${created.title}» сохранён как черновик.`)
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true })
        return
      }
      setFormError(err.message)
    } finally {
      setSaving(false)
    }
  }

  async function onCreateLesson(event) {
    event.preventDefault()
    if (lessonSaving) return

    const trimmedTitle = lessonTitle.trim()
    if (!lessonModuleId) {
      setLessonError('Выберите курс и модуль.')
      return
    }
    if (trimmedTitle.length < 3) {
      setLessonError('Название урока должно быть не короче 3 символов.')
      return
    }

    setLessonSaving(true)
    setLessonError('')
    setNotice('')
    try {
      const created = await authorizedRequest((token) =>
        createTeacherLesson(token, {
          moduleId: lessonModuleId,
          title: trimmedTitle,
          content: lessonContent.trim(),
          createConference: lessonCreateConference,
        }),
      )
      setLessonTitle('')
      setLessonContent('')
      setLessonCreateConference(false)
      setLessonOpen(false)
      setNotice(`Урок «${created.title}» добавлен в модуль. Он виден ученикам после публикации.`)
      setCourses((current) =>
        (current ?? []).map((course) =>
          course.id === lessonCourseId
            ? { ...course, lessonsCount: course.lessonsCount + 1 }
            : course,
        ),
      )
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true })
        return
      }
      setLessonError(err.message)
    } finally {
      setLessonSaving(false)
    }
  }

  async function onOpenSubmission(submissionId) {
    setOpenedId(submissionId)
    setOpened(null)
    setOpenedError('')
    setOpenedLoading(true)
    setReviewError('')
    setReviewScore('')
    setReviewComment('')
    try {
      const detail = await authorizedRequest((token) => fetchTeacherSubmission(token, submissionId))
      setOpened(detail)
      setReviewScore(detail.review ? String(detail.review.score) : '')
      setReviewComment(detail.review?.comment ?? '')
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true })
        return
      }
      setOpenedError(err.message)
    } finally {
      setOpenedLoading(false)
    }
  }

  async function onReview(returnForRevision) {
    if (reviewing || !opened) return

    const score = Number(reviewScore)
    if (!Number.isInteger(score) || score < 1 || score > 100) {
      setReviewError('Оценка — целое число от 1 до 100.')
      return
    }

    setReviewing(true)
    setReviewError('')
    try {
      await authorizedRequest((token) =>
        reviewTeacherSubmission(token, opened.id, {
          score,
          comment: reviewComment,
          returnForRevision,
        }),
      )
      setOpenedId(null)
      setOpened(null)
      setSubmissions((current) => (current ?? []).filter((item) => item.id !== opened.id))
      setNotice(
        returnForRevision
          ? 'Работа возвращена ученику на доработку.'
          : 'Работа проверена, оценка сохранена.',
      )
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true })
        return
      }
      setReviewError(err.message)
    } finally {
      setReviewing(false)
    }
  }

  if (!session) return null

  const role = session.user?.role
  if (role !== 'TEACHER' && role !== 'ADMIN') {
    return (
      <main id="main" className="account-page">
        <div className="container">
          <h1>Кабинет преподавателя</h1>
          <p className="form-error account-error" role="alert">
            Раздел доступен преподавателю. Войдите под учётной записью преподавателя.
          </p>
          <div className="account-actions">
            <Link className="button" to="/account">
              В личный кабинет
            </Link>
            <Link className="button button-outline" to="/login?role=teacher">
              Сменить аккаунт
            </Link>
          </div>
        </div>
      </main>
    )
  }

  return (
    <main id="main" className="account-page teacher-page">
      <div className="container">
        <header className="student-head">
          <div>
            <p className="eyebrow">Кабинет преподавателя</p>
            <h1>Конструктор курсов</h1>
            <p className="muted">Создавайте курсы и наполняйте их модулями и уроками.</p>
          </div>
          <div className="account-actions">
            <Link className="button button-outline" to="/account">
              Личный кабинет
            </Link>
            <button
              type="button"
              className="button button-accent"
              onClick={() => {
                setFormOpen((open) => !open)
                setFormError('')
              }}
              aria-expanded={formOpen}
            >
              <Icon name="plus" className="login-role-icon" /> Создать курс
            </button>
            <button
              type="button"
              className="button button-outline"
              onClick={() => {
                setLessonOpen((open) => !open)
                setLessonError('')
              }}
              aria-expanded={lessonOpen}
              disabled={!courses || courses.length === 0}
            >
              <Icon name="plus" className="login-role-icon" /> Добавить урок
            </button>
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

        {formOpen ? (
          <section className="card teacher-create" aria-labelledby="teacher-create-title">
            <h2 id="teacher-create-title">Новый курс</h2>
            <p className="muted">
              Курс сохранится как черновик — ученики увидят его только после публикации.
            </p>
            <form className="form" onSubmit={onCreate} noValidate>
              <label className="field">
                <span>Название</span>
                <input
                  name="title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Например, TypeScript с нуля"
                  maxLength={200}
                  required
                />
              </label>
              <label className="field">
                <span>Описание</span>
                <textarea
                  name="description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Чему научатся ученики и какие темы войдут в курс"
                  rows={5}
                  maxLength={5000}
                  required
                />
              </label>
              {formError ? (
                <p className="form-error" role="alert">
                  {formError}
                </p>
              ) : null}
              <div className="teacher-form-actions">
                <button type="submit" className="button" disabled={saving}>
                  {saving ? 'Сохраняем…' : 'Создать курс'}
                </button>
                <button
                  type="button"
                  className="button button-outline"
                  onClick={() => setFormOpen(false)}
                  disabled={saving}
                >
                  Отмена
                </button>
              </div>
            </form>
          </section>
        ) : null}

        {lessonOpen ? (
          <section className="card teacher-create" aria-labelledby="teacher-lesson-title">
            <h2 id="teacher-lesson-title">Новый урок</h2>
            <p className="muted">Урок добавляется в модуль уже существующего курса и сохраняется как неопубликованный.</p>
            <form className="form" onSubmit={onCreateLesson} noValidate>
              <label className="field">
                <span>Курс</span>
                <select
                  name="course"
                  value={lessonCourseId}
                  onChange={(event) => {
                    const nextId = event.target.value
                    const nextCourse = (courses ?? []).find((course) => course.id === nextId)
                    setLessonCourseId(nextId)
                    setLessonModuleId(nextCourse?.modules?.[0]?.id ?? '')
                  }}
                >
                  <option value="">Выберите курс</option>
                  {(courses ?? []).map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.title}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Модуль</span>
                <select
                  name="module"
                  value={lessonModuleId}
                  onChange={(event) => setLessonModuleId(event.target.value)}
                  disabled={!lessonCourseId}
                >
                  <option value="">
                    {lessonCourseId ? 'Выберите модуль' : 'Сначала выберите курс'}
                  </option>
                  {(courses ?? [])
                    .find((course) => course.id === lessonCourseId)
                    ?.modules?.map((module) => (
                      <option key={module.id} value={module.id}>
                        {module.title}
                      </option>
                    ))}
                </select>
              </label>
              {lessonCourseId && !(courses ?? []).find((course) => course.id === lessonCourseId)?.modules?.length ? (
                <p className="muted">В этом курсе пока нет модулей. Создайте модуль, затем добавьте урок.</p>
              ) : null}
              <label className="field">
                <span>Название</span>
                <input
                  name="lessonTitle"
                  value={lessonTitle}
                  onChange={(event) => setLessonTitle(event.target.value)}
                  placeholder="Например, Типы данных"
                  maxLength={200}
                  required
                />
              </label>
              <label className="field">
                <span>Текст</span>
                <textarea
                  name="lessonContent"
                  value={lessonContent}
                  onChange={(event) => setLessonContent(event.target.value)}
                  placeholder="Материал урока"
                  rows={8}
                  maxLength={50000}
                />
              </label>
              <label className="field field-checkbox">
                <input
                  type="checkbox"
                  name="createConference"
                  checked={lessonCreateConference}
                  onChange={(event) => setLessonCreateConference(event.target.checked)}
                />
                <span>Создать видеоконференцию LiveDigital при публикации</span>
              </label>
              {lessonError ? (
                <p className="form-error" role="alert">
                  {lessonError}
                </p>
              ) : null}
              <div className="teacher-form-actions">
                <button type="submit" className="button" disabled={lessonSaving || !lessonModuleId}>
                  {lessonSaving ? 'Сохраняем…' : 'Добавить урок'}
                </button>
                <button
                  type="button"
                  className="button button-outline"
                  onClick={() => setLessonOpen(false)}
                  disabled={lessonSaving}
                >
                  Отмена
                </button>
              </div>
            </form>
          </section>
        ) : null}

        <section className="student-section" aria-labelledby="teacher-courses-title">
          <div className="student-section-head">
            <h2 id="teacher-courses-title">Мои курсы</h2>
            {courses ? <span className="muted">Всего: {courses.length}</span> : null}
          </div>

          {!courses ? (
            <p className="muted account-loading">Загружаем курсы…</p>
          ) : courses.length === 0 ? (
            <article className="card teacher-empty">
              <h3>Курсов пока нет</h3>
              <p className="muted">Создайте первый курс — он появится здесь и в вашем кабинете.</p>
              <button type="button" className="button" onClick={() => setFormOpen(true)}>
                Создать курс
              </button>
            </article>
          ) : (
            <div className="teacher-grid">
              {courses.map((course) => (
                <article className="card teacher-card" key={course.id}>
                  <div className="teacher-card-head">
                    <span className={`teacher-status teacher-status-${course.status.toLowerCase()}`}>
                      {STATUS_LABELS[course.status] ?? course.status}
                    </span>
                    <span className="muted">{formatDate(course.createdAt)}</span>
                  </div>
                  <h3>{course.title}</h3>
                  <p className="muted teacher-card-description">{course.description}</p>
                  <dl className="teacher-meta">
                    <div>
                      <dt>Уровень</dt>
                      <dd>{LEVEL_LABELS[course.level] ?? course.level}</dd>
                    </div>
                    <div>
                      <dt>Модули</dt>
                      <dd>{course.modulesCount}</dd>
                    </div>
                    <div>
                      <dt>Уроки</dt>
                      <dd>{course.lessonsCount}</dd>
                    </div>
                    <div>
                      <dt>Ученики</dt>
                      <dd>{course.studentsCount}</dd>
                    </div>
                  </dl>
                  {course.pendingReviews > 0 ? (
                    <p className="teacher-pending">На проверке: {course.pendingReviews}</p>
                  ) : null}
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="student-section" aria-labelledby="teacher-submissions-title">
          <div className="student-section-head">
            <h2 id="teacher-submissions-title">Сданные работы</h2>
            <div className="teacher-filters" role="group" aria-label="Фильтр работ">
              {SUBMISSION_FILTERS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={`button button-outline${filter === item.value ? ' is-active' : ''}`}
                  aria-pressed={filter === item.value}
                  onClick={() => {
                    setFilter(item.value)
                    setOpenedId(null)
                    setOpened(null)
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {submissionsError ? (
            <p className="form-error account-error" role="alert">
              {submissionsError}
            </p>
          ) : null}

          {!submissions && !submissionsError ? (
            <p className="muted account-loading">Загружаем работы…</p>
          ) : submissions && submissions.length === 0 ? (
            <article className="card teacher-empty">
              <p className="muted">В этом разделе работ пока нет.</p>
            </article>
          ) : submissions ? (
            <ul className="teacher-submission-list">
              {submissions.map((item) => (
                <li className="card teacher-submission" key={item.id}>
                  <div className="teacher-submission-info">
                    <h3>{item.homework.title}</h3>
                    <p className="muted">
                      {item.student.name} · {item.homework.course.title}
                    </p>
                    <p className="muted">
                      Сдано: {formatDateTime(item.submittedAt)} · Попытка {item.attempt}
                    </p>
                  </div>
                  <div className="teacher-submission-side">
                    <span className="teacher-status">{SUBMISSION_STATUS_LABELS[item.status] ?? item.status}</span>
                    <button
                      type="button"
                      className="button"
                      onClick={() => onOpenSubmission(item.id)}
                      aria-expanded={openedId === item.id}
                    >
                      Открыть
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}

          {openedId ? (
            <article className="card teacher-review" aria-labelledby="teacher-review-title">
              {openedLoading ? <p className="muted account-loading">Загружаем работу…</p> : null}
              {openedError ? (
                <p className="form-error" role="alert">
                  {openedError}
                </p>
              ) : null}
              {opened ? (
                <>
                  <h3 id="teacher-review-title">{opened.homework.title}</h3>
                  <p className="muted">
                    {opened.student.name} · {opened.homework.course.title} · максимум баллов: {opened.homework.maxScore}
                  </p>
                  {opened.text ? <p className="teacher-review-text">{opened.text}</p> : null}
                  {opened.projectUrl ? (
                    <p>
                      <a href={opened.projectUrl} target="_blank" rel="noreferrer">
                        Ссылка на проект
                      </a>
                    </p>
                  ) : null}
                  {Array.isArray(opened.files) && opened.files.length > 0 ? (
                    <ul className="teacher-review-files">
                      {opened.files.map((file) => (
                        <li key={`${file.name}-${file.url}`}>
                          <a href={file.url} target="_blank" rel="noreferrer">
                            {file.name}
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  <form className="form" onSubmit={(event) => event.preventDefault()} noValidate>
                    <label className="field">
                      <span>Комментарий</span>
                      <textarea
                        name="comment"
                        value={reviewComment}
                        onChange={(event) => setReviewComment(event.target.value)}
                        rows={4}
                        maxLength={4000}
                      />
                    </label>
                    <label className="field">
                      <span>Оценка (1–100)</span>
                      <input
                        name="score"
                        type="number"
                        min={1}
                        max={100}
                        step={1}
                        value={reviewScore}
                        onChange={(event) => setReviewScore(event.target.value)}
                      />
                    </label>
                    {reviewError ? (
                      <p className="form-error" role="alert">
                        {reviewError}
                      </p>
                    ) : null}
                    <div className="teacher-form-actions">
                      <button type="button" className="button" disabled={reviewing} onClick={() => onReview(false)}>
                        {reviewing ? 'Сохраняем…' : 'Сохранить проверку'}
                      </button>
                      <button
                        type="button"
                        className="button button-outline"
                        disabled={reviewing}
                        onClick={() => onReview(true)}
                      >
                        Вернуть на доработку
                      </button>
                      <button
                        type="button"
                        className="button button-outline"
                        disabled={reviewing}
                        onClick={() => {
                          setOpenedId(null)
                          setOpened(null)
                        }}
                      >
                        Закрыть
                      </button>
                    </div>
                  </form>
                </>
              ) : null}
            </article>
          ) : null}
        </section>
      </div>
    </main>
  )
}
