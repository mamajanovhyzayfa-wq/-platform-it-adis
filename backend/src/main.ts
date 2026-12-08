import 'reflect-metadata'
import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import swaggerUi from 'swagger-ui-express'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { Logger } from '@nestjs/common'
import { AppModule } from './nest/app.module.js'
import { AllExceptionsFilter } from './nest/common/all-exceptions.filter.js'
import { env } from './config/env.js'
import { allowedOrigins, isAllowedOrigin } from './config/origins.js'
import { errorHandler } from './lib/errors.js'
import { prisma } from './lib/prisma.js'
import { legacyMounts } from './legacy-routers.js'
import { videoWebhookRouter } from './modules/video/video.routes.js'
import { uploadsDir } from './modules/uploads/uploads.routes.js'
import { startLessonReminderLoop } from './modules/schedule/reminders.js'
import { openApiDocument } from './docs/openapi.js'
import { closeRealtime, initRealtime } from './realtime.js'
import { createTenantMiddleware } from './tenant/tenant.middleware.js'
import { branchResolver, tenantPool } from './tenant/runtime.js'
import { closeControlClient } from './tenant/branch-registry.js'

const logger = new Logger('Bootstrap')

async function bootstrap(): Promise<void> {
  // bodyParser отключён: вебхукам LiveDigital нужно сырое тело до express.json.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false })

  // За Caddy реальный адрес клиента приходит в X-Forwarded-For. TRUST_PROXY задаёт число
  // доверенных хопов (на сервере — 1, один Caddy). Без него Express игнорирует заголовок:
  // все клиенты выглядят одним IP прокси (лимиты и аудит), а ссылки на вложения получают
  // http вместо https. Число хопов, а не доверие всем заголовкам: иначе клиент подделает IP.
  if (env.TRUST_PROXY) {
    app.set('trust proxy', /^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY)
  }

  // cross-origin нужен, чтобы вложения из /uploads открывались в мобильном приложении и панели.
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }))
  // Только allowlist: чужой Origin не получает ACAO, а не «разрешённый» заголовок
  // с нашим доменом (иначе прокси и кеши могут принять ответ за разрешённый).
  // Список — APP_ORIGIN + APP_ORIGINS, где поддерживается «*» для поддоменов
  // (https://*.freebuff.site): лендинг и панель живут на хостинге Sites.
  app.use(
    cors({
      origin: (origin, callback) => {
        if (origin === undefined || isAllowedOrigin(origin)) {
          callback(null, true)
          return
        }
        // Отказ виден в логах: без этого браузерное «Failed to fetch» ничем не объяснить.
        logger.warn(`CORS: Origin «${origin}» не входит в allowlist (${allowedOrigins.join(', ')})`)
        callback(null, false)
      },
      credentials: true,
    }),
  )
  logger.log(`CORS: разрешены ${allowedOrigins.join(', ')}`)
  app.use(
    '/uploads',
    express.static(uploadsDir, { maxAge: '7d', index: false, fallthrough: false, dotfiles: 'deny', redirect: false }),
  )
  app.use('/api/video/webhooks', express.raw({ type: 'application/json', limit: '1mb' }), videoWebhookRouter)
  app.use(express.json({ limit: '1mb' }))
  // Филиал определяется по Host и на весь запрос открывается контекст его БД.
  // Middleware стоит до всех маршрутов (включая legacy): ни один обработчик
  // не получает клиента к чужой базе.
  app.use(createTenantMiddleware(branchResolver, tenantPool))
  if (env.NODE_ENV !== 'test') app.use(morgan('tiny'))
  // Swagger описывает все маршруты и схемы — в продакшене он закрыт.
  if (env.NODE_ENV !== 'production') app.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiDocument))

  // Модули, ещё не перенесённые в Nest: тот же сервер, тот же пул БД.
  // Каждый монтируется со своим обработчиком ошибок, чтобы 500 не проваливался в Nest.
  for (const { prefix, router } of legacyMounts) {
    app.use(prefix, router, errorHandler)
  }

  app.useGlobalFilters(new AllExceptionsFilter())
  app.enableShutdownHooks()

  await app.listen(env.PORT)
  const server = app.getHttpServer()
  initRealtime(server)

  // Напоминания о занятиях: цикл живёт в процессе API и останавливается при shutdown.
  const stopReminders = startLessonReminderLoop()

  logger.log(
    `ITadis API: http://localhost:${env.PORT} (${env.NODE_ENV === 'production' ? '' : 'Swagger: /docs, '}health: /healthz)`,
  )

  const shutdown = async (signal: string): Promise<void> => {
    logger.log(`Получен ${signal}, завершаем работу`)
    stopReminders()
    closeRealtime()
    await app.close()
    await tenantPool.disconnectAll()
    await closeControlClient()
    await prisma.$disconnect()
    process.exit(0)
  }

  process.on('SIGINT', () => void shutdown('SIGINT'))
  process.on('SIGTERM', () => void shutdown('SIGTERM'))
}

void bootstrap().catch((error: unknown) => {
  logger.error('Не удалось запустить приложение', error instanceof Error ? error.stack : String(error))
  process.exit(1)
})
