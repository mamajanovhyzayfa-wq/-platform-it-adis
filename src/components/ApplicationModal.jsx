import { useEffect, useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { submitApplication } from '../api.js'
import { Icon, Modal } from './ui.jsx'

/** Роли берутся из тех же значений, что и RoleName на сервере. */
const STUDY_ROLES = [
  { value: 'STUDENT', label: 'Ученик' },
  { value: 'PARENT', label: 'Родитель' },
]

const JOB_ROLES = [
  { value: 'TEACHER', label: 'Преподаватель' },
  { value: 'MANAGER', label: 'Менеджер' },
  { value: 'ADMIN', label: 'Администратор' },
]

const GOALS = [
  {
    id: 'STUDY',
    icon: 'book',
    title: 'Хочу учиться',
    text: 'Для учеников и родителей: подберём курс и формат обучения.',
  },
  {
    id: 'JOB',
    icon: 'users',
    title: 'Хочу работать в ITadis',
    text: 'Для преподавателей, менеджеров и администраторов.',
  },
]

/** Схема зависит от цели: набор ролей и обязательность опыта различаются. */
function schemaFor(type) {
  const roles = type === 'STUDY' ? STUDY_ROLES : JOB_ROLES

  return z.object({
    name: z.string().trim().min(2, 'Укажите имя').max(80, 'Не больше 80 символов'),
    phone: z
      .string()
      .trim()
      .min(9, 'Укажите телефон')
      .max(24, 'Телефон слишком длинный')
      .refine((value) => /^\+?\d{9,15}$/.test(value.replace(/[^\d+]/g, '')), 'Телефон должен содержать 9–15 цифр'),
    email: z
      .string()
      .trim()
      .max(160, 'Слишком длинный email')
      .refine((value) => value === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), 'Проверьте email'),
    role: z.enum(roles.map((role) => role.value), { message: 'Выберите роль' }),
    resumeUrl:
      type === 'JOB'
        ? z
            .string()
            .trim()
            .max(500, 'Слишком длинная ссылка')
            .refine((value) => value === '' || /^https?:\/\/\S+$/.test(value), 'Ссылка вида https://…')
        : z.string().optional(),
    experience:
      type === 'JOB'
        ? z.string().trim().min(10, 'Опишите опыт работы').max(2000, 'Не больше 2000 символов')
        : z.string().optional(),
  })
}

/** Шаг 1: цель обращения. */
function GoalStep({ onPick }) {
  return (
    <div className="apply-goals">
      {GOALS.map((goal) => (
        <button key={goal.id} type="button" className="apply-goal" onClick={() => onPick(goal.id)}>
          <span className="apply-goal-icon">
            <Icon name={goal.icon} />
          </span>
          <strong>{goal.title}</strong>
          <span className="muted">{goal.text}</span>
        </button>
      ))}
    </div>
  )
}

/** Шаг 2: контактные данные и роль. Отправка — только после ответа сервера. */
function ApplicationForm({ type, onBack, onSent }) {
  const schema = useMemo(() => schemaFor(type), [type])
  const roles = type === 'STUDY' ? STUDY_ROLES : JOB_ROLES
  const [failure, setFailure] = useState('')

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      name: '',
      phone: '',
      email: '',
      role: roles[0].value,
      resumeUrl: '',
      experience: '',
    },
  })

  const submit = async (values) => {
    setFailure('')
    try {
      const application = await submitApplication({
        type,
        name: values.name,
        phone: values.phone,
        email: values.email,
        role: values.role,
        resumeUrl: values.resumeUrl,
        experience: values.experience,
      })
      onSent({ ...values, id: application?.id })
    } catch (error) {
      setFailure(error.message)
    }
  }

  return (
    <form className="form" onSubmit={handleSubmit(submit)} noValidate>
      <div className="apply-head">
        <button type="button" className="button button-ghost apply-back" onClick={onBack}>
          ← Назад
        </button>
        <span className="muted">{type === 'STUDY' ? 'Заявка на обучение' : 'Заявка на работу'}</span>
      </div>

      <label className="field">
        <span>Имя</span>
        <input placeholder="Как к вам обращаться" autoComplete="name" aria-invalid={Boolean(errors.name)} {...register('name')} />
        {errors.name ? <em className="field-error">{errors.name.message}</em> : null}
      </label>

      <label className="field">
        <span>Телефон</span>
        <input
          placeholder="+996 700 000 000"
          inputMode="tel"
          autoComplete="tel"
          aria-invalid={Boolean(errors.phone)}
          {...register('phone')}
        />
        {errors.phone ? <em className="field-error">{errors.phone.message}</em> : null}
      </label>

      <label className="field">
        <span>Email</span>
        <input
          placeholder="name@example.com"
          inputMode="email"
          autoComplete="email"
          aria-invalid={Boolean(errors.email)}
          {...register('email')}
        />
        {errors.email ? <em className="field-error">{errors.email.message}</em> : null}
      </label>

      <label className="field">
        <span>{type === 'STUDY' ? 'Кто вы' : 'Желаемая должность'}</span>
        <select aria-invalid={Boolean(errors.role)} {...register('role')}>
          {roles.map((role) => (
            <option key={role.value} value={role.value}>
              {role.label}
            </option>
          ))}
        </select>
        {errors.role ? <em className="field-error">{errors.role.message}</em> : null}
      </label>

      {type === 'JOB' ? (
        <>
          <label className="field">
            <span>Ссылка на резюме или портфолио</span>
            <input
              placeholder="https://…"
              inputMode="url"
              aria-invalid={Boolean(errors.resumeUrl)}
              {...register('resumeUrl')}
            />
            {errors.resumeUrl ? <em className="field-error">{errors.resumeUrl.message}</em> : null}
          </label>

          <label className="field">
            <span>Опыт работы</span>
            <textarea
              rows={4}
              placeholder="Где и кем работали, какие технологии и проекты"
              aria-invalid={Boolean(errors.experience)}
              {...register('experience')}
            />
            {errors.experience ? <em className="field-error">{errors.experience.message}</em> : null}
          </label>
        </>
      ) : null}

      {failure ? (
        <p className="form-error" role="alert">
          {failure}
        </p>
      ) : null}

      <button type="submit" className="button" disabled={isSubmitting}>
        {isSubmitting ? 'Отправляем…' : 'Отправить заявку'}
      </button>
    </form>
  )
}

/**
 * Заявка с лендинга: шаг 1 — цель, шаг 2 — форма (React Hook Form + Zod).
 * Заявка сохраняется в POST /api/applications; подтверждение показывает только
 * после ответа сервера с идентификатором записи.
 */
export function ApplicationModal({ open, onClose }) {
  const [step, setStep] = useState('GOAL')
  const [sent, setSent] = useState(null)

  useEffect(() => {
    if (!open) return
    setStep('GOAL')
    setSent(null)
  }, [open])

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={sent ? undefined : 'Подать заявку'}
      subtitle={sent || step !== 'GOAL' ? undefined : 'С чего начнём? Выберите цель — форму подстроим под неё.'}
      size="sm"
    >
      {sent ? (
        <div className="form-success">
          <span className="form-success-icon">
            <Icon name="check" />
          </span>
          <h2>Заявка отправлена</h2>
          <p>
            Спасибо, {sent.name.trim().split(' ')[0]}. Мы свяжемся по номеру {sent.phone.trim()} в течение рабочего
            дня.
          </p>
          <button type="button" className="button" onClick={onClose}>
            Хорошо
          </button>
        </div>
      ) : step === 'GOAL' ? (
        <GoalStep onPick={setStep} />
      ) : (
        <ApplicationForm type={step} onBack={() => setStep('GOAL')} onSent={setSent} />
      )}
    </Modal>
  )
}
