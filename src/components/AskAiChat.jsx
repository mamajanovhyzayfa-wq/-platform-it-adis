import { useState } from 'react'
import { askAi } from '../api.js'
import { authorizedRequest } from '../auth.js'

/**
 * Кнопка «Спросить AI» и окно чата с AI-помощником.
 * Ответы приходят из POST /api/ai/ask; пока сервер отдаёт заглушку.
 */
export function AskAiChat({ lessonId }) {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function onSubmit(event) {
    event.preventDefault()
    const question = input.trim()
    if (!question || pending) return

    setInput('')
    setError('')
    setMessages((list) => [...list, { role: 'user', content: question }])
    setPending(true)

    try {
      const data = await authorizedRequest((token) => askAi(token, question, lessonId))
      setMessages((list) => [...list, { role: 'assistant', content: data.reply }])
    } catch (err) {
      setError(err.message)
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="ask-ai">
      <button type="button" className="button button-outline ask-ai-toggle" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        Спросить AI
      </button>

      {open ? (
        <section className="ask-ai-window" aria-label="Чат с AI-помощником">
          <header className="ask-ai-head">
            <strong>AI-помощник</strong>
            <button type="button" className="ask-ai-close" onClick={() => setOpen(false)} aria-label="Закрыть чат">
              ×
            </button>
          </header>

          <div className="ask-ai-messages" aria-live="polite">
            {messages.length === 0 ? <p className="muted">Задайте вопрос по уроку.</p> : null}
            {messages.map((message, index) => (
              <p key={index} className={message.role === 'user' ? 'ask-ai-msg ask-ai-msg-user' : 'ask-ai-msg'}>
                {message.content}
              </p>
            ))}
            {pending ? <p className="muted">Думаю…</p> : null}
            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>

          <form className="ask-ai-form" onSubmit={onSubmit}>
            <input
              type="text"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Ваш вопрос"
              maxLength={1000}
              aria-label="Вопрос AI-помощнику"
            />
            <button type="submit" className="button" disabled={pending || !input.trim()}>
              Отправить
            </button>
          </form>
        </section>
      ) : null}
    </div>
  )
}
