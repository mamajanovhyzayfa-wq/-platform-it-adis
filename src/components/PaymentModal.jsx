import { useEffect, useState } from 'react'
import { submitPayment } from '../api.js'
import { Icon, Modal } from './ui.jsx'

const emptyForm = { name: '', phone: '', email: '', comment: '' }

function validate(form) {
  const errors = {}
  if (form.name.trim().length < 2) errors.name = 'Укажите имя'
  if (form.phone.replace(/\D/g, '').length < 9) errors.phone = 'Укажите номер телефона'
  if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) errors.email = 'Проверьте email'
  return errors
}

/**
 * Оформление тарифа: POST /api/payments создаёт заявку на оплату в базе.
 * Карточные данные сайт не принимает и не хранит — оплату подтверждает менеджер.
 */
export function PaymentModal({ plan, onClose }) {
  const [form, setForm] = useState(emptyForm)
  const [errors, setErrors] = useState({})
  const [sending, setSending] = useState(false)
  const [failure, setFailure] = useState('')
  const [created, setCreated] = useState(null)

  useEffect(() => {
    if (!plan) return
    setForm(emptyForm)
    setErrors({})
    setSending(false)
    setFailure('')
    setCreated(null)
  }, [plan])

  if (!plan) return null

  const update = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }))
    setErrors((current) => ({ ...current, [field]: undefined }))
    setFailure('')
  }

  const submit = async (event) => {
    event.preventDefault()
    const nextErrors = validate(form)
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    setSending(true)
    setFailure('')
    try {
      const result = await submitPayment({ plan: plan.slug, ...form })
      setCreated(result)
    } catch (error) {
      setFailure(error.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <Modal
      open={Boolean(plan)}
      onClose={onClose}
      title={created ? undefined : `Оформление тарифа «${plan.name}»`}
      subtitle={created ? undefined : 'Оставьте контакт — менеджер подтвердит оплату и подключит кабинет.'}
      size="sm"
    >
      {created ? (
        <div className="form-success">
          <span className="form-success-icon">
            <Icon name="check" />
          </span>
          <h2>Заявка на оплату создана</h2>
          <p>
            Тариф «{created.planName}», сумма {created.amount} сом. Номер заявки — {created.id.slice(0, 8)}. Менеджер
            свяжется по номеру {form.phone.trim()}, подтвердит оплату и активирует доступ.
          </p>
          <button type="button" className="button" onClick={onClose}>
            Вернуться к тарифам
          </button>
        </div>
      ) : (
        <form className="form" onSubmit={submit} noValidate>
          <div className="pay-summary">
            <span>{plan.name}</span>
            <strong>
              {plan.price} <small>{plan.period}</small>
            </strong>
          </div>

          <label className="field">
            <span>Имя</span>
            <input
              value={form.name}
              onChange={update('name')}
              placeholder="Как к вам обращаться"
              autoComplete="name"
              aria-invalid={Boolean(errors.name)}
              required
            />
            {errors.name ? <em className="field-error">{errors.name}</em> : null}
          </label>

          <label className="field">
            <span>Телефон</span>
            <input
              value={form.phone}
              onChange={update('phone')}
              placeholder="+996 700 000 000"
              inputMode="tel"
              autoComplete="tel"
              aria-invalid={Boolean(errors.phone)}
              required
            />
            {errors.phone ? <em className="field-error">{errors.phone}</em> : null}
          </label>

          <label className="field">
            <span>Email</span>
            <input
              value={form.email}
              onChange={update('email')}
              placeholder="name@example.com"
              inputMode="email"
              autoComplete="email"
              aria-invalid={Boolean(errors.email)}
            />
            {errors.email ? <em className="field-error">{errors.email}</em> : null}
          </label>

          <label className="field">
            <span>Комментарий (необязательно)</span>
            <textarea
              value={form.comment}
              onChange={update('comment')}
              placeholder="Удобное время звонка, способ оплаты"
              rows={3}
              maxLength={1000}
            />
          </label>

          {failure ? (
            <p className="form-error" role="alert">
              {failure}
            </p>
          ) : null}

          <button type="submit" className="button button-accent" disabled={sending}>
            {sending ? 'Создаём заявку…' : 'Оформить тариф'}
          </button>
          <p className="form-note">
            <Icon name="shield" className="form-note-icon" /> Данные карты на сайте не запрашиваются и не хранятся:
            оплату подтверждает менеджер. Нажимая кнопку, вы соглашаетесь на обработку персональных данных.
          </p>
        </form>
      )}
    </Modal>
  )
}
