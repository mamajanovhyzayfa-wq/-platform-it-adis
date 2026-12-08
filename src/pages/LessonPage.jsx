import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { completeLesson, fetchLesson } from '../api.js'
import { authorizedRequest } from '../auth.js'
import { Icon } from '../components/ui.jsx'
import { LessonVideo } from '../components/LessonVideo.jsx'
import { AskAiChat } from '../components/AskAiChat.jsx'
import { ConferenceRoom } from '../components/ConferenceRoom.jsx'

const MATERIAL_LABELS = {
  VIDEO: 'Видео',
  DOCUMENT: 'Документ',
  PRESENTATION: 'Презентация',
  IMAGE: 'Изображение',
  LINK: 'Ссылка',
}

/**
 * Просмотр урока: видео, текст, материалы и кнопка «Завершить урок».
 * Награда начисляется на сервере (POST /lessons/:id/complete) и сохраняется в БД;
 * баланс в карточке — значение, которое вернул сервер, а не расчёт на клиенте.
 */
export function LessonPage() {
  const { lessonId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const base = location.pathname.startsWith('/student') ? '/student' : '/account'
  const [lesson, setLesson] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(false)
  const [coins, setCoins] = useState(null)
  const [conferenceOpen, setConferenceOpen] = useState(false)

  useEffect(() => {
    let alive = true

    authorizedRequest((token) => fetchLesson(token, lessonId))
      .then((data) => {
        if (!alive) return
        setLesson(data)
        setCoins({ balance: null, alreadyCompleted: data.progress?.status === 'COMPLETED' })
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
  }, [lessonId, navigate])

  async function onComplete() {
    if (pending) return
    setPending(true)
    setError('')
    try {
      const result = await authorizedRequest((token) => completeLesson(token, lessonId))
      setCoins({ balance: result.coins.balance, awarded: result.coins.awarded, amount: result.coins.amount })
      setNotice(
        result.coins.awarded
          ? `Урок завершён. Начислено ${result.coins.amount} IT Coins.`
          : 'Урок завершён. Монеты за этот урок уже начислены.',
      )
      const fresh = await authorizedRequest((token) => fetchLesson(token, lessonId))
      setLesson(fresh)
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true })
        return
      }
      setError(err.message)
    } finally {
      setPending(false)
    }
  }

  if (error && !lesson) {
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

  if (!lesson) {
    return (
      <main id="main" className="account-page">
        <div className="container">
          <p className="muted">Загружаем урок…</p>
        </div>
      </main>
    )
  }

  const completed = lesson.progress?.status === 'COMPLETED'
  const isTeacherConference = Boolean(lesson.liveDigitalRoomId)
  const conferenceAvailable = isTeacherConference || lesson.isConferenceActive === true

  return (
    <main id="main" className="account-page">
      <div className="container">
        <header className="account-head">
          <Link className="account-back" to={`${base}/courses/${lesson.course.id}`}>
            <Icon name="arrowLeft" /> {lesson.course.title}
          </Link>
          <p className="eyebrow">{lesson.module.title}</p>
          <h1>{lesson.title}</h1>
          <div className="account-meta">
            <span className="muted">{lesson.durationMinutes} мин</span>
            <span className="muted">
              Прогресс курса: {lesson.course.completedLessons} из {lesson.course.lessonsCount}
            </span>
            {completed ? <span className="login-role">Урок пройден</span> : null}
          </div>
        </header>

        <div className="lesson-layout">
          <article className="card lesson-main">
            {conferenceAvailable ? (
              <div className="lesson-conference-entry">
                <button type="button" className="button" onClick={() => setConferenceOpen((open) => !open)}>
                  {conferenceOpen
                    ? 'Скрыть конференцию'
                    : isTeacherConference
                      ? 'Начать/Управлять конференцией'
                      : 'Подключиться к уроку'}
                </button>
              </div>
            ) : null}

            {conferenceOpen && conferenceAvailable ? (
              <ConferenceRoom
                lessonId={lesson.id}
                mode={isTeacherConference ? 'teacher' : 'participant'}
                initialActive={lesson.isConferenceActive}
                onClose={() => setConferenceOpen(false)}
              />
            ) : null}

            <LessonVideo
              lessonId={lesson.id}
              startAt={lesson.progress?.lastPositionSeconds ?? 0}
              canSaveProgress={lesson.progress?.status !== 'COMPLETED'}
            />

            {lesson.description ? <p className="lesson-lead">{lesson.description}</p> : null}

            {lesson.content ? (
              <div className="lesson-text">
                {lesson.content.split('\n').filter(Boolean).map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>
            ) : (
              <p className="muted">Текстовых материалов к этому уроку нет.</p>
            )}

            {lesson.materials.length > 0 ? (
              <div className="lesson-materials">
                <h2>Материалы</h2>
                <ul className="account-list">
                  {lesson.materials.map((material) => (
                    <li key={material.id}>
                      <div className="account-course">
                        <strong>{material.title}</strong>
                        <span className="muted">{MATERIAL_LABELS[material.type] ?? material.type}</span>
                      </div>
                      <span />
                      <a className="button button-outline" href={material.url} target="_blank" rel="noreferrer">
                        Открыть
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </article>

          <aside className="card account-card lesson-side">
            <h2>IT Coins</h2>
            <p className="account-balance">{coins?.balance ?? '—'}</p>
            <p className="muted">
              {coins?.balance === null
                ? 'Баланс обновится после завершения урока.'
                : 'Баланс из базы данных после начисления.'}
            </p>

            <button type="button" className="button" onClick={onComplete} disabled={pending}>
              {pending ? 'Сохраняем…' : completed ? 'Завершить ещё раз' : 'Завершить урок'}
            </button>

            {notice ? <p className="lesson-notice">{notice}</p> : null}
            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}

            <AskAiChat lessonId={lesson.id} />

            <nav className="lesson-nav">
              {lesson.prevLesson ? (
                <Link className="button button-outline" to={`${base}/lessons/${lesson.prevLesson.id}`}>
                  ← Предыдущий
                </Link>
              ) : null}
              {lesson.nextLesson ? (
                <Link className="button button-outline" to={`${base}/lessons/${lesson.nextLesson.id}`}>
                  Следующий →
                </Link>
              ) : null}
            </nav>
          </aside>
        </div>
      </div>
    </main>
  )
}
