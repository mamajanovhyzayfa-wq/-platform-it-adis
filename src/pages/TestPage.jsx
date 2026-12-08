import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { fetchTest, startTest, submitTest } from '../api.js'
import { authorizedRequest } from '../auth.js'
import { Icon } from '../components/ui.jsx'

const TYPE_LABELS = {
  SINGLE: 'Один ответ',
  MULTIPLE: 'Несколько ответов',
  TEXT: 'Свободный ответ',
  NUMBER: 'Число',
  BOOLEAN: 'Да или нет',
  MATCHING: 'Сопоставление',
}

function formatTime(ms) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function QuestionInput({ question, value, onChange, disabled }) {
  if (question.type === 'SINGLE') {
    return (
      <div className="test-options">
        {question.options.map((option) => (
          <label key={option.id} className={value === option.id ? 'test-option test-option-active' : 'test-option'}>
            <input
              type="radio"
              name={question.id}
              value={option.id}
              checked={value === option.id}
              onChange={() => onChange(option.id)}
              disabled={disabled}
            />
            <span>{option.text}</span>
          </label>
        ))}
      </div>
    )
  }

  if (question.type === 'MULTIPLE') {
    const selected = Array.isArray(value) ? value : []
    return (
      <div className="test-options">
        {question.options.map((option) => {
          const checked = selected.includes(option.id)
          return (
            <label key={option.id} className={checked ? 'test-option test-option-active' : 'test-option'}>
              <input
                type="checkbox"
                value={option.id}
                checked={checked}
                onChange={() =>
                  onChange(
                    checked ? selected.filter((id) => id !== option.id) : [...selected, option.id],
                  )
                }
                disabled={disabled}
              />
              <span>{option.text}</span>
            </label>
          )
        })}
      </div>
    )
  }

  if (question.type === 'BOOLEAN') {
    return (
      <div className="test-options test-options-inline">
        {[
          { label: 'Да', bool: true },
          { label: 'Нет', bool: false },
        ].map((item) => (
          <label key={item.label} className={value === item.bool ? 'test-option test-option-active' : 'test-option'}>
            <input
              type="radio"
              name={question.id}
              checked={value === item.bool}
              onChange={() => onChange(item.bool)}
              disabled={disabled}
            />
            <span>{item.label}</span>
          </label>
        ))}
      </div>
    )
  }

  if (question.type === 'MATCHING') {
    const left = Array.isArray(question.matchPairsLeft) ? question.matchPairsLeft : []
    const right = Array.isArray(question.matchPairsRight) ? question.matchPairsRight : []
    const pairs = Array.isArray(value) ? value : []

    function choose(leftItem, rightItem) {
      const next = pairs.filter((pair) => !pair.startsWith(`${leftItem}::`))
      if (rightItem) next.push(`${leftItem}::${rightItem}`)
      onChange(next)
    }

    return (
      <div className="test-matching">
        {left.map((leftItem) => {
          const current = pairs.find((pair) => pair.startsWith(`${leftItem}::`))?.split('::')[1] ?? ''
          return (
            <label key={leftItem} className="test-match-row">
              <span>{leftItem}</span>
              <select
                value={current}
                onChange={(event) => choose(leftItem, event.target.value)}
                disabled={disabled}
              >
                <option value="">— выберите —</option>
                {right.map((rightItem) => (
                  <option key={rightItem} value={rightItem}>
                    {rightItem}
                  </option>
                ))}
              </select>
            </label>
          )
        })}
      </div>
    )
  }

  if (question.type === 'NUMBER') {
    return (
      <input
        className="test-input"
        type="number"
        value={value === undefined || value === null ? '' : value}
        onChange={(event) => onChange(event.target.value === '' ? null : Number(event.target.value))}
        placeholder="Введите число"
        disabled={disabled}
      />
    )
  }

  return (
    <input
      className="test-input"
      type="text"
      value={typeof value === 'string' ? value : ''}
      onChange={(event) => onChange(event.target.value)}
      placeholder="Введите ответ"
      disabled={disabled}
    />
  )
}

/**
 * Прохождение теста: попытку, таймер, проверку ответов и начисление IT Coins
 * выполняет сервер (POST /tests/:id/start и /submit). Клиент отправляет только
 * введённые значения и показывает результат из ответа API.
 */
export function TestPage() {
  const { testId } = useParams()
  const navigate = useNavigate()

  const [test, setTest] = useState(null)
  const [attempt, setAttempt] = useState(null)
  const [answers, setAnswers] = useState({})
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let alive = true
    authorizedRequest((token) => fetchTest(token, testId))
      .then((payload) => {
        if (alive) setTest(payload)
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
  }, [testId, navigate])

  useEffect(() => {
    if (!attempt || result) return undefined
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [attempt, result])

  const remainingMs = attempt ? new Date(attempt.expiresAt).getTime() - now : 0

  const answeredCount = useMemo(() => {
    if (!test) return 0
    return test.questions.filter((question) => {
      const value = answers[question.id]
      if (Array.isArray(value)) return value.length > 0
      return value !== undefined && value !== null && value !== ''
    }).length
  }, [answers, test])

  async function onStart() {
    if (pending) return
    setPending(true)
    setError('')
    try {
      const started = await authorizedRequest((token) => startTest(token, testId))
      const restored = {}
      for (const saved of started.savedAnswers ?? []) {
        restored[saved.questionId] = saved.value
      }
      setAnswers(restored)
      setAttempt(started)
      setNow(Date.now())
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

  async function onSubmit() {
    if (pending || !attempt || result) return
    setPending(true)
    setError('')
    try {
      const payload = test.questions.map((question) => ({
        questionId: question.id,
        value: answers[question.id] ?? null,
      }))
      const graded = await authorizedRequest((token) => submitTest(token, testId, attempt.attemptId, payload))
      setResult(graded)
      setAttempt(null)
      window.scrollTo({ top: 0, behavior: 'smooth' })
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

  // Время вышло — отправляем то, что успел ответить ученик; сервер проверит срок.
  useEffect(() => {
    if (!attempt || result || pending || remainingMs > 0) return
    void onSubmit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remainingMs, attempt, result, pending])

  if (error && !test) {
    return (
      <main id="main" className="account-page">
        <div className="container">
          <p className="form-error" role="alert">
            {error}
          </p>
          <Link className="button button-outline" to="/student">
            ← В кабинет
          </Link>
        </div>
      </main>
    )
  }

  if (!test) {
    return (
      <main id="main" className="account-page">
        <div className="container">
          <p className="muted">Загружаем тест…</p>
        </div>
      </main>
    )
  }

  if (result) {
    return (
      <main id="main" className="account-page">
        <div className="container">
          <header className="account-head">
            <p className="eyebrow">{test.course.title}</p>
            <h1>{test.title}</h1>
          </header>

          <article className={result.passed ? 'card test-result test-result-passed' : 'card test-result'}>
            <div className="test-result-score">
              <strong>{result.percent}%</strong>
              <span className={result.passed ? 'test-badge test-badge-passed' : 'test-badge'}>
                {result.passed ? 'Тест пройден' : 'Порог не достигнут'}
              </span>
            </div>

            <ul className="test-result-meta">
              <li>
                Баллы: {result.score} из {result.maxScore}
              </li>
              <li>Верных ответов: {result.correctCount}</li>
              <li>Неверных: {result.incorrectCount}</li>
              <li>Вопросов: {result.totalQuestions}</li>
            </ul>

            {result.coins.awarded ? (
              <p className="test-reward">
                <Icon name="coin" className="login-role-icon" /> Начислено {result.coins.amount} IT Coins. Баланс:{' '}
                {result.coins.balance}
              </p>
            ) : (
              <p className="muted">
                {result.passed
                  ? 'Монеты за эту попытку уже начислены ранее.'
                  : `Тест засчитывается при результате не ниже ${test.passingScore}%.`}
              </p>
            )}

            <div className="account-actions">
              <Link className="button" to="/student">
                Вернуться в кабинет
              </Link>
              <button type="button" className="button button-outline" onClick={() => window.location.reload()}>
                Пройти ещё раз
              </button>
            </div>
          </article>

          <section className="student-section">
            <h2>Разбор ответов</h2>
            <ul className="test-review">
              {test.questions.map((question) => {
                const verdict = result.review.find((item) => item.questionId === question.id)
                return (
                  <li key={question.id} className={verdict?.isCorrect ? 'test-review-ok' : 'test-review-fail'}>
                    <span>{question.prompt}</span>
                    <strong>{verdict?.isCorrect ? `+${verdict.pointsAwarded}` : '0'}</strong>
                  </li>
                )
              })}
            </ul>
          </section>
        </div>
      </main>
    )
  }

  return (
    <main id="main" className="account-page">
      <div className="container">
        <header className="account-head">
          <Link className="account-back" to="/student">
            <Icon name="arrowLeft" /> В кабинет
          </Link>
          <p className="eyebrow">{test.course.title}</p>
          <h1>{test.title}</h1>
          {test.description ? <p className="muted">{test.description}</p> : null}
          <div className="account-meta">
            <span className="muted">{test.questions.length} вопросов</span>
            <span className="muted">{test.timeLimitMinutes} минут</span>
            <span className="muted">Порог {test.passingScore}%</span>
            {test.attemptsLeft !== null ? (
              <span className="muted">Осталось попыток: {test.attemptsLeft}</span>
            ) : null}
          </div>
        </header>

        {error ? (
          <p className="form-error account-error" role="alert">
            {error}
          </p>
        ) : null}

        {!attempt ? (
          <article className="card test-intro">
            <h2>Перед началом</h2>
            <ul className="test-rules">
              <li>После старта таймер запустится автоматически и не остановится.</li>
              <li>Ответы можно менять до отправки; неотвеченные вопросы дают 0 баллов.</li>
              <li>Баллы и IT Coins начисляет сервер после проверки.</li>
            </ul>
            <button type="button" className="button" onClick={onStart} disabled={pending}>
              {pending ? 'Запускаем…' : 'Начать тест'}
            </button>
          </article>
        ) : (
          <div className="test-layout">
            <div className="test-questions">
              {test.questions.map((question, index) => (
                <article className="card test-question" key={question.id}>
                  <div className="test-question-head">
                    <span className="test-question-number">{index + 1}</span>
                    <div>
                      <h2>{question.prompt}</h2>
                      <span className="muted">
                        {TYPE_LABELS[question.type] ?? question.type} · {question.points} балл(ов)
                      </span>
                    </div>
                  </div>

                  <QuestionInput
                    question={question}
                    value={answers[question.id]}
                    onChange={(value) => setAnswers((current) => ({ ...current, [question.id]: value }))}
                    disabled={pending}
                  />
                </article>
              ))}
            </div>

            <aside className="card test-side">
              <h2>Время</h2>
              <p className={remainingMs < 60_000 ? 'test-timer test-timer-low' : 'test-timer'}>
                {formatTime(remainingMs)}
              </p>
              <p className="muted">
                Отвечено {answeredCount} из {test.questions.length}
              </p>
              <button type="button" className="button" onClick={onSubmit} disabled={pending}>
                {pending ? 'Проверяем…' : 'Завершить тест'}
              </button>
            </aside>
          </div>
        )}
      </div>
    </main>
  )
}
