import { describe, expect, it } from 'vitest'
import { envSchema } from '../src/config/env.js'

const strong = {
  NODE_ENV: 'production',
  APP_ORIGIN: 'https://itadis.kg',
  JWT_ACCESS_SECRET: 'a'.repeat(48),
  JWT_REFRESH_SECRET: 'b'.repeat(48),
}

function issues(input: Record<string, unknown>) {
  const result = envSchema.safeParse(input)
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'))
}

describe('боевая конфигурация окружения', () => {
  it('принимает длинные разные секреты и https-origin', () => {
    expect(envSchema.safeParse(strong).success).toBe(true)
  })

  it('отклоняет секрет-заглушку из docker-compose', () => {
    expect(issues({ ...strong, JWT_ACCESS_SECRET: 'change-me-access-secret-please' })).toContain(
      'JWT_ACCESS_SECRET',
    )
  })

  it('отклоняет короткий секрет', () => {
    expect(issues({ ...strong, JWT_REFRESH_SECRET: 'short-secret' })).toContain('JWT_REFRESH_SECRET')
  })

  it('отклоняет одинаковые access и refresh секреты', () => {
    expect(issues({ ...strong, JWT_REFRESH_SECRET: strong.JWT_ACCESS_SECRET })).toContain('JWT_REFRESH_SECRET')
  })

  it('отклоняет http-origin в продакшене', () => {
    expect(issues({ ...strong, APP_ORIGIN: 'http://178.95.255.37' })).toContain('APP_ORIGIN')
  })

  it('не мешает разработке и тестам работать на дефолтах', () => {
    expect(envSchema.safeParse({ NODE_ENV: 'development' }).success).toBe(true)
    expect(envSchema.safeParse({ NODE_ENV: 'test' }).success).toBe(true)
  })
})
