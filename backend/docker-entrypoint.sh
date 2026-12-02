#!/bin/sh
# Миграции применяются до старта API: иначе контейнер поднимается на устаревшей
# схеме и запросы к новым таблицам (заявки, сессии) отвечают 500.
set -e

if [ -n "$DATABASE_URL" ]; then
  echo "[entrypoint] prisma migrate deploy"
  npx prisma migrate deploy
else
  echo "[entrypoint] DATABASE_URL не задан — миграции пропущены"
fi

exec node dist/src/main.js
