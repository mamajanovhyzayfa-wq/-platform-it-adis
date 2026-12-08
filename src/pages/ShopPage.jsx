import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { createShopOrder, fetchCoinBalance, fetchShopOrders, fetchShopProducts } from '../api.js'
import { authorizedRequest } from '../auth.js'
import { Icon } from '../components/ui.jsx'

const STATUS_LABELS = {
  NEW: 'На рассмотрении',
  APPROVED: 'Одобрена',
  ISSUED: 'Выдана',
  REJECTED: 'Отклонена',
}

const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })

function formatDate(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : dateFormat.format(date)
}

/**
 * Магазин наград: товары, списание IT Coins и заявки.
 * Баланс после обмена возвращает сервер (POST /shop/orders) в одной транзакции
 * с заявкой, поэтому клиент не считает монеты сам.
 */
export function ShopPage() {
  const navigate = useNavigate()
  const [products, setProducts] = useState(null)
  const [orders, setOrders] = useState([])
  const [balance, setBalance] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pendingId, setPendingId] = useState(null)

  function load() {
    return Promise.all([
      authorizedRequest((token) => fetchShopProducts(token)),
      authorizedRequest((token) => fetchShopOrders(token)),
      authorizedRequest((token) => fetchCoinBalance(token)),
    ])
  }

  useEffect(() => {
    let alive = true
    load()
      .then(([productsPayload, ordersPayload, balancePayload]) => {
        if (!alive) return
        setProducts(productsPayload.items)
        setOrders(ordersPayload.items)
        setBalance(balancePayload.balance)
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
  }, [navigate])

  async function onBuy(product) {
    if (pendingId) return
    setPendingId(product.id)
    setError('')
    setNotice('')
    try {
      await authorizedRequest((token) => createShopOrder(token, product.id))
      const [productsPayload, ordersPayload, balancePayload] = await load()
      setProducts(productsPayload.items)
      setOrders(ordersPayload.items)
      setBalance(balancePayload.balance)
      setNotice(`Заявка на «${product.title}» отправлена. Монеты списаны с баланса.`)
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true })
        return
      }
      setError(err.message)
    } finally {
      setPendingId(null)
    }
  }

  return (
    <main id="main" className="account-page">
      <div className="container">
        <header className="student-head">
          <div>
            <Link className="account-back" to="/student">
              <Icon name="arrowLeft" /> В кабинет
            </Link>
            <p className="eyebrow">IT Coins</p>
            <h1>Магазин наград</h1>
            <p className="muted">Обменивайте монеты за учёбу на мерч, консультации и цифровые награды.</p>
          </div>
          <div className="card shop-balance">
            <span className="student-stat-label">Ваш баланс</span>
            <strong className="account-balance">{balance}</strong>
            <span className="muted">IT Coins</span>
          </div>
        </header>

        {error ? (
          <p className="form-error account-error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? <p className="login-notice account-error">{notice}</p> : null}

        {!products ? (
          <p className="muted account-loading">Загружаем товары…</p>
        ) : products.length === 0 ? (
          <p className="muted account-loading">Магазин пока пуст — товары появятся позже.</p>
        ) : (
          <section className="student-section">
            <div className="student-section-head">
              <h2>Товары</h2>
              <span className="muted">{products.length} шт.</span>
            </div>
            <div className="shop-grid">
              {products.map((product) => {
                const affordable = balance >= product.priceCoins
                const outOfStock = product.stock <= 0
                return (
                  <article className="card shop-product" key={product.id}>
                    <div className="shop-product-head">
                      <span className="student-course-icon" aria-hidden="true">
                        <Icon name="box" />
                      </span>
                      <span className="shop-category">{product.category}</span>
                    </div>
                    <h3>{product.title}</h3>
                    <p className="muted">{product.description}</p>
                    {product.terms ? <p className="shop-terms">{product.terms}</p> : null}

                    <div className="shop-product-foot">
                      <span className="shop-price">
                        <Icon name="coin" className="login-role-icon" /> {product.priceCoins}
                      </span>
                      <span className="muted">{outOfStock ? 'Нет в наличии' : `В наличии: ${product.stock}`}</span>
                    </div>

                    <button
                      type="button"
                      className="button"
                      onClick={() => onBuy(product)}
                      disabled={pendingId !== null || outOfStock || !affordable}
                      title={!affordable ? 'Недостаточно IT Coins' : undefined}
                    >
                      {pendingId === product.id
                        ? 'Отправляем…'
                        : outOfStock
                          ? 'Нет в наличии'
                          : affordable
                            ? 'Обменять'
                            : 'Недостаточно монет'}
                    </button>
                  </article>
                )
              })}
            </div>
          </section>
        )}

        <section className="student-section">
          <div className="student-section-head">
            <h2>Мои заявки</h2>
            <span className="muted">{orders.length} шт.</span>
          </div>
          {orders.length === 0 ? (
            <p className="muted">Заявок пока нет.</p>
          ) : (
            <ul className="account-list">
              {orders.map((order) => (
                <li key={order.id}>
                  <div className="account-course">
                    <strong>{order.product.title}</strong>
                    <span className="muted">
                      {formatDate(order.createdAt)} · {order.product.priceCoins} IT Coins
                    </span>
                  </div>
                  <span />
                  <span className={`shop-status shop-status-${order.status.toLowerCase()}`}>
                    {STATUS_LABELS[order.status] ?? order.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  )
}
