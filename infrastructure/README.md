# Infrastructure

Каталог для конфигураций развёртывания ITadis: production-надстройка над compose, конфиг Caddy
(TLS, HTTPS-прокси на API) и пошаговый runbook. Локальная разработка описана в корневом
`docker-compose.yml`.

**Запуск на сервере:** [PROD-SETUP.md](./PROD-SETUP.md) — DNS, `.env`, файрвол, `up --build`,
проверки и откат.

## Что уже есть

| Файл | Назначение |
| --- | --- |
| `../docker-compose.yml` | PostgreSQL 16, Redis 7, backend для локальной разработки (видео — облако LiveDigital); БД и Redis слушают только `127.0.0.1` |
| `docker-compose.prod.yml` | Production-надстройка: Caddy 80/443, backend только на loopback, том для вложений |
| `caddy/Caddyfile` | TLS Let's Encrypt, HSTS и заголовки безопасности, прокси `/api`, `/uploads`, `/socket.io` на `backend:4000` |
| `PROD-SETUP.md` | Runbook: DNS → `.env` → файрвол → передеплой → проверки |
| `../backend/Dockerfile` | Сборка образа backend |
| `../.env.example` | Переменные compose: порты, БД, LiveDigital, `API_DOMAIN` |

## Целевая production-топология

```
                ┌───────────────────────────────────────────┐
   HTTPS/WSS    │  nginx                                    │
  ────────────▶ │  • TLS (Let's Encrypt)                    │
                │  • app.itadis.kg      → admin-web (SPA)   │
                │  • itadis.kg          → лендинг           │
                │  • api.itadis.kg/api  → backend:4000      │
                │  • api.itadis.kg/socket.io → WebSocket    │
                └───────────────┬───────────────────────────┘
                                │
                ┌───────────────▼───────────────┐
                │  backend (Node 20, 1–N реплик)│
                │  NestJS + Socket.IO           │
                └───┬───────────────┬───────────┘
                    │               │
        ┌───────────▼───┐   ┌───────▼────────┐
        │ PostgreSQL 16 │   │ Redis 7        │
        │ managed, HA   │   │ rate limit/кеш │
        └───────────────┘   └────────────────┘
                    │
        ┌───────────▼────────────────────────────┐
        │ LiveDigital (облако)                   │
        │ комнаты, WebRTC, облачная запись       │
        └────────────────────────────────────────┘
```

## Что уже есть и что осталось

Терминатор TLS и прокси API сделаны на Caddy (`caddy/Caddyfile` + `docker-compose.prod.yml`):
nginx не нужен, сертификат Let's Encrypt выпускается и продлевается автоматически, WebSocket
`/socket.io` проксируется с upgrade-заголовками. Осталось добавить:

- `backup/postgres-backup.sh` — `pg_dump` по расписанию, ротация, проверка восстановления.
- `monitoring/` — health-проверки (`/healthz`), сбор логов, алерты по 5xx и доступности БД.
- `scripts/livedigital-webhook.ts` — идемпотентная регистрация вебхука LiveDigital на
  `https://api.itadis.kg/api/video/webhooks/livedigital`.
- `scripts/bootstrap-admin.ts` — создание первого администратора без демо-данных.

## Чек-лист перед публикацией

### Секреты

- [ ] `JWT_ACCESS_SECRET` и `JWT_REFRESH_SECRET` — случайные, ≥ 32 символов, разные, не из примеров.
- [ ] Персональный токен LiveDigital, секрет вебхука и SMTP — только в секретах окружения, не в git
  и не в мобильном бандле.
- [ ] `APP_ORIGIN` — точный origin админ-панели.
- [ ] Демо-аккаунты из seed отсутствуют в production.

### База данных

- [ ] Управляемый PostgreSQL с ежедневными бэкапами и проверкой восстановления.
- [ ] Схема обновляется автоматически: `prisma migrate deploy` выполняется в entrypoint контейнера backend до старта API (`backend/docker-entrypoint.sh`), каталог `prisma/migrations` в git.
- [ ] Пул соединений рассчитан на число реплик backend.

### Сеть и безопасность

- [ ] HTTPS обязателен; HSTS; редирект с HTTP.
- [ ] WebSocket `/socket.io` проксируется с upgrade-заголовками.
- [ ] Rate limiting вынесен в Redis при нескольких репликах.
- [x] Порты PostgreSQL/Redis не доступны из интернета: привязаны к `127.0.0.1` в `docker-compose.yml`, backend в продакшене — `BACKEND_BIND=127.0.0.1`.
- [x] HTTPS-терминатор и заголовки безопасности — `infrastructure/caddy/Caddyfile`.
- [ ] Логи без персональных данных и токенов.

### LiveDigital

- [ ] `LIVEDIGITAL_PERSONAL_TOKEN` и `LIVEDIGITAL_SPACE_ID` заданы в secrets продакшена.
- [ ] Вебхук пространства указывает на `https://api.itadis.kg/api/video/webhooks/livedigital`,
  `LIVEDIGITAL_WEBHOOK_SECRET` совпадает с секретом в кабинете.
- [ ] Облачная запись включена в тарифе; записи доступны только через авторизованные маршруты.
- [ ] Персональный токен не попадает в клиентские сборки и логи.

### Мобильные сборки

- [ ] `eas.json` с профилями `development`, `preview`, `production`.
- [ ] Application ID `kg.itadis.app` и bundle identifier совпадают с магазинами.
- [ ] Иконка, splash, версии и разрешения камеры/микрофона заданы в `app.json`.
- [ ] Push-уведомления и deep linking настроены (после подключения `expo-notifications`).

### Наблюдаемость

- [ ] Health-check `/healthz` в балансировщике.
- [ ] Алерты: доступность API, 5xx, ошибки БД, заполнение диска, неудачные вебхуки.
- [ ] Ротация и хранение логов ≥ 30 дней.
