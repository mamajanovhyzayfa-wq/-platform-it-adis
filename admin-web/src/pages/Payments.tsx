import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { adminApi, type AdminPayment } from '../api/admin'
import { errorMessage } from '../api/client'

const statuses = [
  { value: 'NEW', label: 'Новые' },
  { value: 'CONTACTED', label: 'Связались' },
  { value: 'PAID', label: 'Оплачены' },
  { value: 'CANCELED', label: 'Отменены' },
  { value: 'ALL', label: 'Все' },
] as const

const statusLabels: Record<AdminPayment['status'], string> = {
  NEW: 'Новая',
  CONTACTED: 'Связались',
  PAID: 'Оплачена',
  CANCELED: 'Отменена',
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
}

function formatAmount(payment: AdminPayment) {
  return new Intl.NumberFormat('ru-RU').format(payment.amount) + ' ' + payment.currency
}

/**
 * Заявки на оплату тарифов с лендинга.
 * Карточных данных здесь нет и быть не может: менеджер подтверждает факт оплаты вручную.
 */
export function PaymentsPage() {
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<(typeof statuses)[number]['value']>('NEW')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [notice, setNotice] = useState<string | null>(null)

  const payments = useQuery({
    queryKey: ['admin-payments', page, status, search],
    queryFn: () => adminApi.payments({ page, limit: 20, status, search }),
  })

  const update = useMutation({
    mutationFn: (payload: { id: string; status: 'CONTACTED' | 'PAID' | 'CANCELED' }) =>
      adminApi.updatePayment(payload.id, payload.status),
    onSuccess: (_data, payload) => {
      setNotice(
        payload.status === 'PAID'
          ? 'Оплата подтверждена, заявка закрыта.'
          : payload.status === 'CANCELED'
            ? 'Заявка отменена.'
            : 'Отмечено, что с клиентом связались.',
      )
      void queryClient.invalidateQueries({ queryKey: ['admin-payments'] })
    },
    onError: (error) => setNotice(errorMessage(error)),
  })

  const totalPages = payments.data ? Math.max(1, Math.ceil(payments.data.total / payments.data.limit)) : 1

  return (
    <div className="stack">
      <header className="page-header">
        <div>
          <h1>Оплаты</h1>
          <p className="muted">Заявки на тарифы с лендинга и подтверждение оплаты менеджером.</p>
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
      {payments.isLoading ? <div className="state">Загрузка…</div> : null}
      {payments.error ? <div className="alert alert-error">{errorMessage(payments.error)}</div> : null}

      {payments.data ? (
        payments.data.items.length === 0 ? (
          <div className="card muted">Заявок в этом статусе нет.</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Клиент</th>
                  <th>Тариф</th>
                  <th>Сумма</th>
                  <th>Статус</th>
                  <th>Создана</th>
                  <th>Обработал</th>
                  <th>Действия</th>
                </tr>
              </thead>
              <tbody>
                {payments.data.items.map((payment) => (
                  <tr key={payment.id}>
                    <td>
                      {payment.name}
                      <div className="muted small">{payment.phone}</div>
                      {payment.email ? <div className="muted small">{payment.email}</div> : null}
                      {payment.comment ? <div className="code-block">{payment.comment}</div> : null}
                    </td>
                    <td>
                      {payment.planName}
                      <div className="muted small">{payment.planSlug}</div>
                    </td>
                    <td>{formatAmount(payment)}</td>
                    <td>
                      <span className={`badge badge-${payment.status.toLowerCase()}`}>{statusLabels[payment.status]}</span>
                    </td>
                    <td className="muted small">{formatDate(payment.createdAt)}</td>
                    <td className="muted small">
                      {payment.processedBy
                        ? `${payment.processedBy.firstName} ${payment.processedBy.lastName}`
                        : '—'}
                      {payment.processedAt ? (
                        <div className="muted small">{formatDate(payment.processedAt)}</div>
                      ) : null}
                    </td>
                    <td>
                      <div className="row-actions">
                        {payment.status === 'NEW' ? (
                          <button
                            className="button button-small"
                            type="button"
                            disabled={update.isPending}
                            onClick={() => update.mutate({ id: payment.id, status: 'CONTACTED' })}
                          >
                            Связались
                          </button>
                        ) : null}
                        {payment.status !== 'PAID' && payment.status !== 'CANCELED' ? (
                          <button
                            className="button button-small"
                            type="button"
                            disabled={update.isPending}
                            onClick={() => update.mutate({ id: payment.id, status: 'PAID' })}
                          >
                            Оплачено
                          </button>
                        ) : null}
                        {payment.status !== 'PAID' && payment.status !== 'CANCELED' ? (
                          <button
                            className="button button-small button-ghost"
                            type="button"
                            disabled={update.isPending}
                            onClick={() => update.mutate({ id: payment.id, status: 'CANCELED' })}
                          >
                            Отменить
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
          Страница {page} из {totalPages} · всего {payments.data?.total ?? 0}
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
