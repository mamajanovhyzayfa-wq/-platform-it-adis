import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { adminApi, type AdminApplication } from '../api/admin'
import { errorMessage } from '../api/client'

const statuses = [
  { value: 'NEW', label: 'Новые' },
  { value: 'REVIEWING', label: 'На рассмотрении' },
  { value: 'ACCEPTED', label: 'Приняты' },
  { value: 'REJECTED', label: 'Отклонены' },
  { value: 'ALL', label: 'Все' },
] as const

const types = [
  { value: 'ALL', label: 'Все заявки' },
  { value: 'STUDY', label: 'Учёба' },
  { value: 'JOB', label: 'Работа' },
] as const

const statusLabels: Record<AdminApplication['status'], string> = {
  NEW: 'Новая',
  REVIEWING: 'На рассмотрении',
  ACCEPTED: 'Принята',
  REJECTED: 'Отклонена',
}

/** Классы плашек уже есть в стилях панели: переиспользуем ближайшие по смыслу. */
const statusBadges: Record<AdminApplication['status'], string> = {
  NEW: 'badge-new',
  REVIEWING: 'badge-contacted',
  ACCEPTED: 'badge-approved',
  REJECTED: 'badge-rejected',
}

const roleLabels: Record<AdminApplication['role'], string> = {
  STUDENT: 'Ученик',
  PARENT: 'Родитель',
  TEACHER: 'Преподаватель',
  MANAGER: 'Менеджер',
  ADMIN: 'Администратор',
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
}

/**
 * Заявки с лендинга: «Хочу учиться» и «Хочу работать».
 * Менеджер и администратор связываются с кандидатом и меняют статус;
 * каждое решение сервер пишет в журнал аудита.
 */
export function ApplicationsPage() {
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<(typeof statuses)[number]['value']>('NEW')
  const [type, setType] = useState<(typeof types)[number]['value']>('ALL')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [notice, setNotice] = useState<string | null>(null)

  const applications = useQuery({
    queryKey: ['admin-applications', page, status, type, search],
    queryFn: () => adminApi.applications({ page, limit: 20, status, type, search }),
  })

  const update = useMutation({
    mutationFn: (payload: { id: string; status: 'REVIEWING' | 'ACCEPTED' | 'REJECTED' }) =>
      adminApi.updateApplication(payload.id, payload.status),
    onSuccess: (_data, payload) => {
      setNotice(
        payload.status === 'ACCEPTED'
          ? 'Заявка принята.'
          : payload.status === 'REJECTED'
            ? 'Заявка отклонена.'
            : 'Отмечено, что с заявителем связались.',
      )
      void queryClient.invalidateQueries({ queryKey: ['admin-applications'] })
    },
    onError: (error) => setNotice(errorMessage(error)),
  })

  const totalPages = applications.data ? Math.max(1, Math.ceil(applications.data.total / applications.data.limit)) : 1

  return (
    <div className="stack">
      <header className="page-header">
        <div>
          <h1>Заявки</h1>
          <p className="muted">Обращения с лендинга: обучение и трудоустройство.</p>
        </div>
      </header>

      <div className="filters">
        <input
          placeholder="Поиск по имени, телефону, email"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value)
            setPage(1)
          }}
        />
        <select
          value={type}
          onChange={(event) => {
            setType(event.target.value as (typeof types)[number]['value'])
            setPage(1)
          }}
        >
          {types.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
      </div>

      <div className="tabs" role="tablist">
        {statuses.map((item) => (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={status === item.value}
            className={status === item.value ? 'tab tab-active' : 'tab'}
            onClick={() => {
              setStatus(item.value)
              setPage(1)
            }}
          >
            {item.label}
          </button>
        ))}
      </div>

      {notice ? <div className="alert">{notice}</div> : null}
      {applications.isLoading ? <div className="state">Загрузка…</div> : null}
      {applications.error ? <div className="alert alert-error">{errorMessage(applications.error)}</div> : null}

      {applications.data ? (
        applications.data.items.length === 0 ? (
          <div className="card muted">Заявок в этом статусе нет.</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Заявитель</th>
                  <th>Цель</th>
                  <th>Роль</th>
                  <th>Статус</th>
                  <th>Создана</th>
                  <th>Обработал</th>
                  <th>Действия</th>
                </tr>
              </thead>
              <tbody>
                {applications.data.items.map((application) => (
                  <tr key={application.id}>
                    <td>
                      {application.name}
                      <div className="muted small">{application.phone}</div>
                      {application.email ? <div className="muted small">{application.email}</div> : null}
                    </td>
                    <td>{application.type === 'STUDY' ? 'Учёба' : 'Работа'}</td>
                    <td>
                      {roleLabels[application.role]}
                      {application.experience ? <div className="code-block">{application.experience}</div> : null}
                      {application.resumeUrl ? (
                        <a href={application.resumeUrl} target="_blank" rel="noreferrer" className="muted small">
                          Резюме / портфолио
                        </a>
                      ) : null}
                    </td>
                    <td>
                      <span className={`badge ${statusBadges[application.status]}`}>
                        {statusLabels[application.status]}
                      </span>
                    </td>
                    <td className="muted small">{formatDate(application.createdAt)}</td>
                    <td className="muted small">
                      {application.processedBy
                        ? `${application.processedBy.firstName} ${application.processedBy.lastName}`
                        : '—'}
                      {application.processedAt ? (
                        <div className="muted small">{formatDate(application.processedAt)}</div>
                      ) : null}
                    </td>
                    <td>
                      <div className="row-actions">
                        {application.status === 'NEW' ? (
                          <button
                            className="button button-small"
                            type="button"
                            disabled={update.isPending}
                            onClick={() => update.mutate({ id: application.id, status: 'REVIEWING' })}
                          >
                            Связаться
                          </button>
                        ) : null}
                        {application.status !== 'ACCEPTED' && application.status !== 'REJECTED' ? (
                          <button
                            className="button button-small"
                            type="button"
                            disabled={update.isPending}
                            onClick={() => update.mutate({ id: application.id, status: 'ACCEPTED' })}
                          >
                            {application.type === 'JOB' ? 'Принять на работу' : 'Принять на обучение'}
                          </button>
                        ) : null}
                        {application.status !== 'ACCEPTED' && application.status !== 'REJECTED' ? (
                          <button
                            className="button button-small button-ghost"
                            type="button"
                            disabled={update.isPending}
                            onClick={() => update.mutate({ id: application.id, status: 'REJECTED' })}
                          >
                            Отклонить
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}

      <div className="pagination">
        <button className="button button-ghost" type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
          Назад
        </button>
        <span className="muted small">
          Страница {page} из {totalPages} · всего {applications.data?.total ?? 0}
        </span>
        <button
          className="button button-ghost"
          type="button"
          disabled={page >= totalPages}
          onClick={() => setPage((p) => p + 1)}
        >
          Вперёд
        </button>
      </div>
    </div>
  )
}
