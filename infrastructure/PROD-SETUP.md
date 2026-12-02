# Production: HTTPS для API, закрытые порты и передеплой backend

Пошаговый запуск на VPS (`178.95.255.37`). Выполнять по порядку, команды — от пользователя
с `sudo` (или root). Всё, что нужно из репозитория, уже лежит в `main`.

Итоговая схема:

```
Интернет ──80/443──▶ Caddy (TLS, HSTS) ──▶ backend:4000 (только loopback)
                                              ├── postgres:5432 (только loopback)
                                              └── redis:6379    (только loopback)
```

Порты 4000, 5432 и 6379 после шага 4 наружу не публикуются: в `docker-compose.yml` они
привязаны к `127.0.0.1`, а `BACKEND_BIND=127.0.0.1` убирает публикацию API. `TRUST_PROXY=1`
сообщает backend, что перед ним ровно один прокси: иначе все клиенты одного Caddy выглядели
бы одним IP (общий лимит запросов), а ссылки на вложения отдавались бы по `http`.

---

## 1. DNS для API

Нужно DNS-имя: Let's Encrypt не выдаёт сертификат на голый IP.

```bash
# на сервере: запись должна указывать на этот сервер
dig +short api.itadis.kg
# ожидается 178.95.255.37
```

Домена нет? Используйте `nip.io` — он резолвит имя в зашитый IP, и HTTP-01 проходит:
`178.95.255.37.nip.io`. Это рабочий, но публичный сервис: для продакшена лучше
собственный поддомен. Именно это имя стоит по умолчанию в `.env.production` лендинга,
поэтому оно же должно попасть в `API_DOMAIN` ниже.

## 2. Обновить код на сервере

```bash
cd /opt/itadis          # путь к репозиторию на сервере
git status --short      # локальных правок в docker-compose.yml быть не должно
git pull --ff-only origin main
```

Если репозитория на сервере нет:

```bash
sudo git clone https://github.com/mamajanovhyzayfa-wq/-platform-it-adis.git /opt/itadis
cd /opt/itadis
```

Новый `main` содержит миграции `20261201194653_add_payments` и
`20261202120000_livedigital_video` — они уже применены к боевой БД. `prisma migrate deploy`
в контейнере увидит их в `_prisma_migrations` и ничего не будет менять повторно.

## 3. Переменные окружения

Создать `/opt/itadis/.env` (права `600`, файл в `.gitignore`):

```bash
cd /opt/itadis
cat > .env <<'EOF'
# --- HTTPS ---
API_DOMAIN=178.95.255.37.nip.io
APP_ORIGIN=https://platform-it-adis-nmtovk.freebuff.site

# --- Сеть: наружу только Caddy ---
BACKEND_BIND=127.0.0.1
# Один хоп — Caddy: адрес клиента из X-Forwarded-For (лимиты, аудит, https-ссылки вложений).
TRUST_PROXY=1
BACKEND_PORT=4000
POSTGRES_PORT=5432
REDIS_PORT=6379

# --- База ---
POSTGRES_USER=itadis
POSTGRES_PASSWORD=ЗАМЕНИТЕ_НА_ТЕКУЩИЙ_ПАРОЛЬ
POSTGRES_DB=itadis

# --- Секреты: openssl rand -base64 48, два разных значения ---
JWT_ACCESS_SECRET=
JWT_REFRESH_SECRET=

# --- LiveDigital (пусто = видео отвечает 503, остальной API работает) ---
LIVEDIGITAL_API_URL=https://moodhood-api.livedigital.space/v1
LIVEDIGITAL_PERSONAL_TOKEN=
LIVEDIGITAL_SPACE_ID=
LIVEDIGITAL_WEBHOOK_SECRET=
EOF
chmod 600 .env
```

Секреты:

```bash
sed -i "s|^JWT_ACCESS_SECRET=.*|JWT_ACCESS_SECRET=$(openssl rand -base64 48)|" .env
sed -i "s|^JWT_REFRESH_SECRET=.*|JWT_REFRESH_SECRET=$(openssl rand -base64 48)|" .env
```

`POSTGRES_PASSWORD` должен совпадать с текущим паролем базы (в томе `postgres_data` он
зафиксирован при первой инициализации). Смена пароля — шаг 8.

`NODE_ENV=production` задан в compose: backend не стартует с JWT-секретами короче 32
символов, заглушками или с `APP_ORIGIN` без `https://` (`backend/src/config/env.ts`).
Смена JWT-секретов разлогинивает всех — один раз это ожидаемо.

## 4. Закрыть порты

Docker публикует порты в обход `ufw`, поэтому защита сделана на уровне привязки
(`127.0.0.1`), а `ufw` закрывает всё остальное:

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp        # SSH: если порт другой — укажите свой
sudo ufw allow 80/tcp        # ACME + редирект на HTTPS
sudo ufw allow 443/tcp
sudo ufw allow 443/udp       # HTTP/3
sudo ufw --force enable
sudo ufw status verbose
```

Если у провайдера есть внешний файрвол/security group — там тоже откройте 22, 80, 443
и удалите правила для 4000, 5432, 6379.

## 5. Передеплой backend и Caddy

```bash
cd /opt/itadis
# проверка подстановки переменных (ничего не запускает)
docker compose -f docker-compose.yml -f infrastructure/docker-compose.prod.yml config >/dev/null && echo "compose ok"

docker compose -f docker-compose.yml -f infrastructure/docker-compose.prod.yml up -d --build
```

Что должно быть в логах:

```bash
docker compose -f docker-compose.yml -f infrastructure/docker-compose.prod.yml logs --tail=100 backend
# [entrypoint] prisma migrate deploy
# No pending migrations to apply.   (или список применённых)
# ITadis API: http://localhost:4000 (health: /healthz)

docker compose -f docker-compose.yml -f infrastructure/docker-compose.prod.yml logs --tail=50 caddy
# certificate obtained successfully ... api.itadis.kg
```

Проверить, что наружу смотрит только Caddy:

```bash
sudo ss -ltnp | grep -E ':(80|443|4000|5432|6379)\b'
# 80/443 — docker-proxy (caddy)
# 4000/5432/6379 — только 127.0.0.1
```

Если на `0.0.0.0:4000` всё ещё висит старый процесс API (не из compose) — остановите его
(`systemctl stop <юнит>` или `kill <pid>`), иначе `up` упадёт с «address already in use».

## 6. Проверки (со своего компьютера, не с сервера)

```bash
API=https://178.95.255.37.nip.io

curl -fsS "$API/healthz"; echo
curl -fsSI "$API/api/health" | grep -iE 'strict-transport-security|x-content-type|referrer-policy'
curl -sS -o /dev/null -w 'http -> %{http_code}\n' "http://178.95.255.37.nip.io/api/health"   # 308

# закрытые порты: ожидается refused / timeout
nc -zv -w3 178.95.255.37 5432
nc -zv -w3 178.95.255.37 6379
nc -zv -w3 178.95.255.37 4000
```

Вход через HTTPS (подставьте реальный пароль администратора, в файлы его не пишите):

```bash
curl -fsS -X POST "$API/api/auth/login" \
  -H 'content-type: application/json' \
  -d '{"email":"admin@itadis.kg","password":"<пароль>"}' | head -c 300
```

Ожидается JSON с `accessToken`, а не HTML и не ошибка TLS.

## 7. Переключить лендинг на HTTPS-API (VITE_API_URL)

Лендинг больше не зависит от воркера-прокси: адрес API вшивается в сборку из
`.env.production` (`VITE_API_URL=https://178.95.255.37.nip.io/api`). Поэтому статическая
публикация сайта (кнопка «Publish» в панели, которая подкладывает воркер-заглушку без
`/api`) вход и заявки не ломает — запросы идут сразу на HTTPS-домен Caddy.

Порядок важен: сначала поднять HTTPS-API (шаги 1–6), только потом пересобирать сайт.
Пока `https://178.95.255.37.nip.io/healthz` не отвечает, не публикуйте лендинг заново:
текущая сборка в `main` уже ходит на этот адрес, и без него вход и заявки отдадут сетевую ошибку.

```bash
# с любого компьютера: API должен ответить JSON, а не ошибку TLS
curl -fsS https://178.95.255.37.nip.io/healthz; echo
curl -sS -o /dev/null -w 'preflight -> %{http_code}\n' -X OPTIONS \
  https://178.95.255.37.nip.io/api/auth/login \
  -H 'Origin: https://platform-it-adis-nmtovk.freebuff.site' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type'   # ожидается 204
```

Когда оба ответа в порядке — пересоберите и переопубликуйте лендинг (`npm run build`
читает `.env.production`, затем деплой сайта с `freebuff.sites.json`). Это можно поручить
агенту: «передеплой лендинг после HTTPS-API».

Сменить домен API: отредактировать `VITE_API_URL` в `.env.production`, `npm run build`,
передеплой. Если у API появится собственный поддомен, заодно обновите `API_DOMAIN` в `.env`
на сервере и перезапустите Caddy.

Запасной путь встроен в клиент (`src/api.js`): если адрес из `VITE_API_URL` не ответил
(нет TLS, порт закрыт, домен не резолвится) или ответил не JSON, запрос автоматически
повторяется на тот же origin `/api`. Там его принимает воркер `sites/worker.js`, который
проксирует `/api`, `/uploads` на `API_ORIGIN` (по умолчанию `http://178.95.255.37.nip.io:4000`).
Сработавший адрес запоминается до перезагрузки страницы, поэтому повторная попытка
делается один раз, а не на каждый запрос. Логические ошибки API (401, 422) повтор не вызывают.

Основной путь — отдельный сервис-шлюз `https://itadis-api-gateway-bnvgt4.freebuff.site`
(сайт «ITadis API Gateway», воркер `sites/gateway-worker.js`, манифест `freebuff.gateway.json`).
Он живёт отдельно от лендинга, поэтому кнопка «Publish», которая пересобирает сайт с
воркером-заглушкой, его не трогает. Шлюз сам выставляет CORS (backend пока отдаёт
`ACAO=http://localhost:8081`, потому что `APP_ORIGINS` на сервере не применён) и
проксирует `/api`, `/uploads`, `/socket.io` на `API_ORIGIN`.

Итог: вход и заявки больше не зависят ни от кнопки «Publish», ни от Caddy. Когда
HTTPS-API на `178.95.255.37.nip.io` поднимут, достаточно поменять `VITE_API_URL`
в `.env.production` на его адрес и пересобрать лендинг — шлюз останется запасным путём.
Тот же смысл у поля `API_ORIGIN` у самого шлюза: без пересборки лендинга он переезжает
на HTTPS-адрес API.

После переключения порт 4000 можно закрыть окончательно (шаг 4): лендингу он больше не нужен.

## 8. Сменить пароль PostgreSQL (рекомендуется)

Порты закрыты, но пароль `itadis` из примеров всё ещё слабый:

```bash
cd /opt/itadis
docker compose exec postgres psql -U itadis -d itadis \
  -c "ALTER USER itadis WITH PASSWORD 'НОВЫЙ_ПАРОЛЬ';"
# затем обновить POSTGRES_PASSWORD в .env и перезапустить backend
docker compose -f docker-compose.yml -f infrastructure/docker-compose.prod.yml up -d backend
```

## 9. Откат

Миграции не откатываются автоматически (forward-only). Откат кода:

```bash
cd /opt/itadis
git log --oneline -3
git checkout <предыдущий-коммит>
docker compose -f docker-compose.yml -f infrastructure/docker-compose.prod.yml up -d --build backend
```

Остановить всё: `docker compose -f docker-compose.yml -f infrastructure/docker-compose.prod.yml down`
(данные в томах сохраняются).

---

## Диагностика: «вход не работает» и «заявка не отправляется»

Симптомы в браузере и их причины (проверять по порядку):

| Что видно | Причина | Где чинить |
|---|---|---|
| `405` на `POST /api/auth/login` и `/api/applications`, в ответе HTML лендинга | сборка без `VITE_API_URL` (нет `.env.production`) и сайт опубликован без воркера-прокси `sites/worker.js` | `npm run build` с актуальным `.env.production` и передеплой с `freebuff.sites.json` |
| `Failed to fetch` / `ERR_CONNECTION_REFUSED` на `https://178.95.255.37.nip.io/api/...` | HTTPS-API ещё не поднят: Caddy не запущен, порт 443 закрыт или нет сертификата | шаги 1–6: `up -d --build` с `API_DOMAIN`, открыть 80/443, проверить `curl https://…/healthz` |
| `404` на `/api/applications` | на сервере работает старый образ без модуля заявок | `git pull` + `up -d --build backend` |
| `401 «Неверный email/телефон или пароль»` на `student@itadis.com` | сид не выполнен на боевой БД (или другой `DATABASE_URL`) | `node prisma/seed.ts` в контейнере backend |
| `CORS`/`Failed to fetch`, `ACAO: http://localhost:8081` | в `.env` сервера неверный `APP_ORIGIN` | задать `APP_ORIGIN=https://platform-it-adis-nmtovk.freebuff.site` и перезапустить backend |

Важно: сайт нельзя публиковать кнопкой «Publish» в панели. Она собирает статику в
`freebuff-sites-build/` с воркером-заглушкой (`fetch → env.ASSETS.fetch`) и затирает
прокси `sites/worker.js`, после чего `/api/*` снова отвечает `405`. Публикация — только
через `freebuff.sites.json` (в нём `entrypoint: worker.js`).

Проверка API снаружи (сайт не участвует):

```bash
curl -fsS http://178.95.255.37:4000/healthz; echo
curl -sS -o /dev/null -w '%{http_code}\n' -X OPTIONS http://178.95.255.37:4000/api/auth/login \
  -H 'Origin: https://platform-it-adis-nmtovk.freebuff.site' \
  -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: content-type'
# ожидается 204 и Access-Control-Allow-Origin: https://platform-it-adis-nmtovk.freebuff.site
```

Перезапуск backend, миграции и сид на сервере:

```bash
ssh root@178.95.255.37
cd /opt/itadis
git pull --ff-only origin main

# .env: адрес сайта и разрешённые Origin (CORS). APP_ORIGIN обязателен и с https.
sed -i 's|^APP_ORIGIN=.*|APP_ORIGIN=https://platform-it-adis-nmtovk.freebuff.site|' .env
grep -q '^APP_ORIGINS=' .env || echo 'APP_ORIGINS=https://*.freebuff.site' >> .env

docker compose -f docker-compose.yml -f infrastructure/docker-compose.prod.yml up -d --build backend
# entrypoint сам выполняет `prisma migrate deploy` — в логах «No pending migrations to apply»
docker compose -f docker-compose.yml -f infrastructure/docker-compose.prod.yml logs --tail=40 backend

# Сид: в prod-образе нет tsx, поэтому seed.ts запускается Node 24 напрямую (type stripping).
docker compose -f docker-compose.yml -f infrastructure/docker-compose.prod.yml exec backend node prisma/seed.ts
```

Проверка после перезапуска:

```bash
API=http://178.95.255.37:4000
curl -sS -X POST "$API/api/auth/login" -H 'content-type: application/json' \
  -d '{"identifier":"student@itadis.com","password":"123456"}' | head -c 200; echo
curl -sS -X POST "$API/api/applications" -H 'content-type: application/json' \
  -d '{"type":"STUDY","name":"Проверка","phone":"+996700000000","email":"check@example.com","role":"STUDENT","consent":true}' | head -c 200; echo
# первый ответ — JSON с accessToken, второй — {"id":…,"status":"NEW"}
```

То же самое локально (без Docker):

```bash
cd backend
cat > .env <<'EOF'
DATABASE_URL=postgresql://itadis:itadis@localhost:5432/itadis?schema=public
APP_ORIGIN=http://localhost:5173
APP_ORIGINS=https://*.freebuff.site
JWT_ACCESS_SECRET=local-access-secret-0123456789abcdef
JWT_REFRESH_SECRET=local-refresh-secret-0123456789abcdef
EOF
npx prisma migrate deploy
npx prisma db seed      # те же аккаунты @itadis.com / 123456
npm run dev             # API на http://localhost:4000

# в другом терминале — лендинг
cd ..
VITE_API_URL=http://localhost:4000/api npm run dev
```

Если локально всё работает, а на сайте нет — смотрите в DevTools Network адрес запроса: он должен быть `https://platform-it-adis-nmtovk.freebuff.site/api/...` (тот же origin), а не `http://178.95.255.37:4000/...` (смешанный контент браузер блокирует).

---

## Ограничения, о которых стоит знать

- **Один `APP_ORIGIN`.** CORS и Socket.IO пускают только точный origin из `APP_ORIGIN`.
  Если админ-панель будет на другом домене, браузерные запросы к API заблокируются:
  панель нужно либо проксировать через тот же домен (`/admin`), либо расширить
  allowlist в `backend/src/main.ts` и `backend/src/realtime.ts`.
- **Вложения.** В `docker-compose.prod.yml` каталог `/app/uploads` вынесен в том `uploads`,
  иначе пересборка образа стирает загруженные файлы.
- **Сертификат.** `tls internal` (самоподписанный) не подходит: Worker сайта и браузеры
  не доверяют ему. Нужен домен с валидным Let's Encrypt — Caddy получает его сам.
- **127.0.0.1 и внешний доступ.** После шага 5 подключиться к БД с ноутбука
  (`psql -h 178.95.255.37`) больше нельзя — это и есть цель. Для администрирования
  используйте `docker compose exec postgres psql -U itadis -d itadis` на сервере или
  SSH-туннель: `ssh -L 5432:127.0.0.1:5432 user@178.95.255.37`.
