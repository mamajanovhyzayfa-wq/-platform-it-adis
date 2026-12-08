import { useEffect, useState } from 'react'
import {
  joinLessonConference,
  setLessonConferenceActive,
  setLessonConferenceRecording,
} from '../api.js'
import { authorizedRequest } from '../auth.js'

/**
 * Конференция урока LiveDigital для преподавателя.
 * Ссылка на комнату выпускается сервером (POST /lessons/:id/conference/join) и встраивается
 * через iframe — токены провайдера в браузер не попадают. Панель управления умеет только то,
 * что есть в API LiveDigital: запуск и завершение конференции для учеников и запись комнаты.
 * Отключение микрофонов участников и принудительное завершение для всех в API не документированы,
 * поэтому здесь не реализованы — их выполняют встроенные элементы управления комнаты.
 */
export function ConferenceRoom({ lessonId, mode = 'teacher', initialActive = false, onClose }) {
  const isTeacher = mode === 'teacher'
  const [joinUrl, setJoinUrl] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [active, setActive] = useState(initialActive)
  const [recording, setRecording] = useState(false)
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let alive = true

    authorizedRequest((token) => joinLessonConference(token, lessonId))
      .then((data) => {
        if (!alive) return
        setJoinUrl(data.url)
      })
      .catch((err) => {
        if (!alive) return
        setError(err.message)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })

    return () => {
      alive = false
    }
  }, [lessonId])

  async function runAction(action, onSuccess, failureText) {
    if (pending) return
    setPending(true)
    setError('')
    setNotice('')
    try {
      const result = await authorizedRequest((token) => action(token))
      onSuccess(result)
    } catch (err) {
      setError(err.message || failureText)
    } finally {
      setPending(false)
    }
  }

  function toggleActive() {
    runAction(
      (token) => setLessonConferenceActive(token, lessonId, !active),
      (result) => {
        setActive(result.isConferenceActive)
        setNotice(
          result.isConferenceActive
            ? 'Конференция открыта: ученики могут подключиться.'
            : 'Конференция завершена для учеников.',
        )
      },
      'Не удалось изменить состояние конференции.',
    )
  }

  function toggleRecording() {
    const next = !recording
    runAction(
      (token) => setLessonConferenceRecording(token, lessonId, next),
      () => {
        setRecording(next)
        setNotice(next ? 'Запись комнаты включена.' : 'Запись комнаты остановлена.')
      },
      'Не удалось изменить запись.',
    )
  }

  return (
    <section className="card conference-room" aria-labelledby="conference-room-title">
      <header className="conference-room-head">
        <h2 id="conference-room-title">Конференция урока</h2>
        {onClose ? (
          <button type="button" className="button button-outline" onClick={onClose}>
            Закрыть
          </button>
        ) : null}
      </header>

      {isTeacher ? (
        <div className="conference-controls" role="toolbar" aria-label="Управление конференцией">
          <button type="button" className="button" onClick={toggleActive} disabled={pending || loading}>
            {active ? 'Завершить для учеников' : 'Открыть для учеников'}
          </button>
          <button type="button" className="button button-outline" onClick={toggleRecording} disabled={pending || loading}>
            {recording ? 'Остановить запись' : 'Начать запись'}
          </button>
        </div>
      ) : null}

      {notice ? <p className="lesson-notice">{notice}</p> : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      {loading ? <p className="muted">Подключаем комнату…</p> : null}
      {joinUrl ? (
        <iframe
          className="conference-frame"
          title="Видеоконференция LiveDigital"
          src={joinUrl}
          allow="camera; microphone; display-capture; autoplay; fullscreen"
          allowFullScreen
        />
      ) : null}
    </section>
  )
}
