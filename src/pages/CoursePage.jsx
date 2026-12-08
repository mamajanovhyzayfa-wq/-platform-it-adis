import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { fetchCourse } from '../api.js'
import { authorizedRequest } from '../auth.js'
import { Icon } from '../components/ui.jsx'

const LEVEL_LABELS = {
  BEGINNER: 'Начальный',
  INTERMEDIATE: 'Средний',
  ADVANCED: 'Продвинутый',
}

const STATUS_LABELS = {
  COMPLETED: 'Пройден',
  IN_PROGRESS: 'Продолжается',
  NOT_STARTED: 'Не начат',
}

/** Курс ученика: модули и уроки из GET /courses/:id. */
export function CoursePage() {
  const { courseId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  // Кабинет ученика живёт на /student, старые ссылки /account продолжают работать.
  const base = location.pathname.startsWith('/student') ? '/student' : '/account'
  const [course, setCourse] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true

    authorizedRequest((token) => fetchCourse(token, courseId))
      .then((data) => {
        if (alive) setCourse(data)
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
  }, [courseId, navigate])

  if (error) {
    return (
      <main id="main" className="account-page">
        <div className="container">
          <p className="form-error" role="alert">
            {error}
          </p>
          <Link className="button button-outline" to={base}>
            ← В кабинет
          </Link>
        </div>
      </main>
    )
  }

  if (!course) {
    return (
      <main id="main" className="account-page">
        <div className="container">
          <p className="muted">Загружаем курс…</p>
        </div>
      </main>
    )
  }

  return (
    <main id="main" className="account-page">
      <div className="container">
        <header className="account-head">
          <Link className="account-back" to={base}>
            <Icon name="arrowLeft" /> В кабинет
          </Link>
          <p className="eyebrow">{course.category?.title ?? 'Курс'}</p>
          <h1>{course.title}</h1>
          <div className="account-meta">
            <span className="muted">{course.teacher.name}</span>
            <span className="muted">{LEVEL_LABELS[course.level] ?? course.level}</span>
            <span className="muted">
              {course.completedLessons} из {course.lessonsCount} уроков
            </span>
          </div>
          <div className="account-actions">
            <span className="account-progress" aria-hidden="true">
              <span style={{ width: `${Math.min(100, Math.max(0, course.progress))}%` }} />
            </span>
            <span className="account-percent">{course.progress}%</span>
          </div>
          <p className="muted">{course.description}</p>
        </header>

        <div className="course-modules">
          {course.modules.map((module) => (
            <section key={module.id} className="card account-card">
              <h2>
                Модуль {module.position}. {module.title}
              </h2>
              {module.description ? <p className="muted">{module.description}</p> : null}

              <ul className="account-list">
                {module.lessons.map((lesson) => (
                  <li key={lesson.id}>
                    <div className="account-course">
                      <strong>{lesson.title}</strong>
                      <span className="muted">
                        {lesson.durationMinutes} мин · {STATUS_LABELS[lesson.status] ?? lesson.status}
                      </span>
                    </div>
                    <span />
                    <Link className="button button-outline" to={`${base}/lessons/${lesson.id}`}>
                      {lesson.status === 'COMPLETED' ? 'Повторить' : 'Открыть'}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </main>
  )
}
