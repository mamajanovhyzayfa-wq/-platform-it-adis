import { useEffect, useRef, useState } from 'react'
import { fetchLessonPlayback, saveLessonProgress } from '../api.js'
import { authorizedRequest } from '../auth.js'
import { Icon } from './ui.jsx'

const PROVIDER_LABELS = {
  html5: 'HTML5',
  livedigital: 'LiveDigital',
}

/**
 * Блок видеоплеера урока.
 *
 * Источник видео приходит из GET /lessons/:id/playback, а не из карточки урока:
 * сейчас это обычный HTML5-плеер, но тот же контракт вернёт адрес LiveDigital,
 * когда на сервере появятся ключи провайдера. Персональный токен LiveDigital
 * на клиент не передаётся — за него отвечает сервер.
 */
export function LessonVideo({ lessonId, startAt = 0, canSaveProgress = true }) {
  const videoRef = useRef(null)
  const [playback, setPlayback] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    setPlayback(null)
    setError('')

    authorizedRequest((token) => fetchLessonPlayback(token, lessonId))
      .then((data) => {
        if (alive) setPlayback(data)
      })
      .catch((err) => {
        if (alive) setError(err.message)
      })

    return () => {
      alive = false
    }
  }, [lessonId])

  /** Позиция сохраняется на сервере при паузе и в конце ролика. */
  function savePosition() {
    if (!canSaveProgress) return
    const seconds = videoRef.current?.currentTime
    if (!seconds) return
    authorizedRequest((token) => saveLessonProgress(token, lessonId, seconds)).catch(() => {
      /* позиция не критична: урок можно завершить и без неё */
    })
  }

  function onLoadedMetadata() {
    const video = videoRef.current
    if (!video || !startAt) return
    // Продолжаем с сохранённой позиции, если она ещё в пределах ролика.
    if (startAt > 0 && (!Number.isFinite(video.duration) || startAt < video.duration - 2)) {
      video.currentTime = startAt
    }
  }

  return (
    <section className="lesson-video-block" aria-label="Видео урока">
      <div className="lesson-video-head">
        <h2>Видео урока</h2>
        {playback && playback.provider !== 'none' ? (
          <span className="lesson-video-badge">{PROVIDER_LABELS[playback.provider] ?? playback.provider}</span>
        ) : null}
      </div>

      {!playback && !error ? <div className="lesson-video-empty muted">Загружаем видео…</div> : null}

      {error ? (
        <div className="lesson-video-empty">
          <p className="form-error" role="alert">
            {error}
          </p>
        </div>
      ) : null}

      {playback && playback.status === 'empty' ? (
        <div className="lesson-video-empty">
          <Icon name="video" className="lesson-video-icon" />
          <p>{playback.message}</p>
          <p className="muted">Материалы урока доступны ниже.</p>
        </div>
      ) : null}

      {playback && playback.status === 'not_configured' ? (
        <div className="lesson-video-empty">
          <Icon name="video" className="lesson-video-icon" />
          <p>{playback.message}</p>
          <p className="muted">Плеер включится автоматически, когда провайдер будет настроен на сервере.</p>
        </div>
      ) : null}

      {playback && playback.status === 'ready' && playback.url ? (
        <video
          ref={videoRef}
          className="lesson-video"
          src={playback.url}
          controls
          preload="metadata"
          playsInline
          onLoadedMetadata={onLoadedMetadata}
          onPause={savePosition}
          onEnded={savePosition}
        >
          Ваш браузер не поддерживает воспроизведение видео.
        </video>
      ) : null}
    </section>
  )
}
