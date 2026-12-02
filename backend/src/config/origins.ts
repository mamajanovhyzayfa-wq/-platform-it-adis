import { env } from './env.js'

/**
 * Список Origin, которым браузер разрешает обращаться к API.
 *
 * Основной адрес сайта — APP_ORIGIN; APP_ORIGINS добавляет остальные через запятую.
 * Звёздочка в начале хоста разрешает поддомены: `https://*.freebuff.site` покрывает
 * и продакшн-ссылку Sites, и её preview. Это нужно, потому что лендинг и панель
 * живут на *.freebuff.site, а API — на отдельном сервере: без ACAO браузер
 * блокирует POST и показывает «Не удалось войти».
 */
interface OriginRule {
  protocol: string
  host: string
  hostname: string
  wildcard: boolean
}

function parseRule(value: string): OriginRule | null {
  const trimmed = value.trim()
  if (!trimmed) return null

  try {
    const url = new URL(trimmed)
    return {
      protocol: url.protocol,
      host: url.host.toLowerCase(),
      hostname: url.hostname.toLowerCase(),
      wildcard: url.hostname.startsWith('*.'),
    }
  } catch {
    // Кривое значение в APP_ORIGINS не должно ронять API: просто игнорируем правило.
    return null
  }
}

export const allowedOrigins: string[] = [env.APP_ORIGIN, ...env.APP_ORIGINS.split(',')].filter(
  (value) => value.trim().length > 0,
)

const rules = allowedOrigins.map(parseRule).filter((rule): rule is OriginRule => rule !== null)

/** Точное совпадение схемы и хоста; для правила с «*» — сам домен и любой его поддомен. */
export function isAllowedOrigin(origin: string): boolean {
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return false
  }

  const protocol = url.protocol
  const host = url.host.toLowerCase()
  const hostname = url.hostname.toLowerCase()

  return rules.some((rule) => {
    if (rule.protocol !== protocol) return false
    if (!rule.wildcard) return rule.host === host

    const suffix = rule.hostname.slice(2)
    return hostname === suffix || hostname.endsWith(`.${suffix}`)
  })
}
