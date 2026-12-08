import 'dotenv/config'
import { z } from 'zod'

/** Значения-заглушки, которые нельзя использовать в продакшене. */
const PLACEHOLDER_SECRET = /change-me|replace-with|please|dev-|secret-only|example/i

const baseSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  // Сколько прокси-хопов стоит перед API: за Caddy — 1. Пусто — X-Forwarded-* не доверяем.
  TRUST_PROXY: z.string().trim().default(''),
  APP_ORIGIN: z.string().default('http://localhost:8081'),
  // Дополнительные адреса сайта через запятую. «*» разрешает поддомены:
  // https://*.freebuff.site — хостинг лендинга и панели (Sites).
  APP_ORIGINS: z.string().trim().default('https://*.freebuff.site'),
  DATABASE_URL: z.string().default('postgresql://itadis:itadis@localhost:5432/itadis?schema=public'),
  // Control-plane БД с реестром филиалов. Пусто — однодомный режим:
  // все запросы обслуживает БД из DATABASE_URL, филиал не определяется по домену.
  CONTROL_DATABASE_URL: z.string().optional(),
  // Филиал по умолчанию для однодомного режима и старых access-токенов.
  DEFAULT_BRANCH_ID: z.string().trim().min(1).default('default'),
  // Кеш резолвера доменов (мс) и максимум открытых пулов БД филиалов.
  BRANCH_CACHE_TTL_MS: z.coerce.number().int().min(0).default(60_000),
  TENANT_POOL_MAX: z.coerce.number().int().min(1).max(200).default(20),
  JWT_ACCESS_SECRET: z.string().min(16).default('dev-access-secret-change-me'),
  JWT_REFRESH_SECRET: z.string().min(16).default('dev-refresh-secret-change-me'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().default('IT Adis <no-reply@itadis.local>'),
  // Видеозанятия (LiveDigital). Без токена и пространства модуль отвечает 503.
  LIVEDIGITAL_API_URL: z.string().url().default('https://moodhood-api.livedigital.space/v1'),
  LIVEDIGITAL_PERSONAL_TOKEN: z.string().optional(),
  LIVEDIGITAL_SPACE_ID: z.string().optional(),
  // Секрет вебхука пространства: без него события провайдера не принимаются.
  LIVEDIGITAL_WEBHOOK_SECRET: z.string().optional(),
  // AI-помощник: ключ только на сервере, клиент его не видит.
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  AI_DAILY_REQUEST_LIMIT: z.coerce.number().int().min(1).max(1000).default(30),
  // Локальный каталог вложений чата и решений (в продакшене — объектное хранилище).
  UPLOADS_DIR: z.string().default('uploads'),
  // Необязательный токен Expo для повышенных лимитов push-рассылки.
  EXPO_ACCESS_TOKEN: z.string().optional(),
})

/**
 * В продакшене дефолтные и короткие секреты недопустимы: иначе любой, кто
 * знает исходники, подписывает себе access-токен с ролью ADMIN. Проверка
 * падает на старте, чтобы сервис не поднялся в небезопасной конфигурации.
 */
export const envSchema = baseSchema.superRefine((value, ctx) => {
  if (value.NODE_ENV !== 'production') return

  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
    const secret = value[key]
    if (secret.length < 32) {
      ctx.addIssue({
        code: 'custom',
        path: [key],
        message: 'в продакшене нужен секрет не короче 32 символов (например, openssl rand -base64 48)',
      })
    }
    if (PLACEHOLDER_SECRET.test(secret)) {
      ctx.addIssue({
        code: 'custom',
        path: [key],
        message: 'значение-заглушка недопустимо в продакшене',
      })
    }
  }

  if (value.JWT_ACCESS_SECRET === value.JWT_REFRESH_SECRET) {
    ctx.addIssue({
      code: 'custom',
      path: ['JWT_REFRESH_SECRET'],
      message: 'JWT_REFRESH_SECRET должен отличаться от JWT_ACCESS_SECRET',
    })
  }

  if (!value.APP_ORIGIN.startsWith('https://')) {
    ctx.addIssue({
      code: 'custom',
      path: ['APP_ORIGIN'],
      message: 'в продакшене нужен https-адрес сайта (CORS и куки не работают по http)',
    })
  }
})

export const env = envSchema.parse(process.env)
export type Env = typeof env
