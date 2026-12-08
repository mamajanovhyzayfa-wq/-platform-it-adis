import type { NextFunction, Request, RequestHandler, Response } from 'express'
import { env } from '../config/env.js'
import { BranchResolver, type BranchRecord } from './branch-resolver.js'
import { defaultBranchRecord } from './branch-registry.js'
import { runWithTenant } from './tenant-context.js'
import { TenantPrismaPool } from './tenant-pool.js'

/** Маршруты без арендатора: health, документация и control-plane платформы. */
const TENANT_EXEMPT_PREFIXES = ['/healthz', '/docs', '/api/control']

function isExempt(path: string): boolean {
  return TENANT_EXEMPT_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
}

function reject(res: Response, status: number, code: string, message: string): void {
  res.status(status).json({ code, message })
}

/**
 * Определяет филиал по домену и открывает контекст его БД на весь запрос.
 *
 * Правила:
 * 1. Домен берётся только из заголовка Host (учитывая X-Forwarded-Host за прокси).
 * 2. Ни путь, ни query, ни тело запроса не могут выбрать другой филиал.
 * 3. Неизвестный домен — 404, неактивный филиал — 503, данные не отдаются.
 * 4. Без CONTROL_DATABASE_URL работает однодомный режим с БД из DATABASE_URL.
 */
export function createTenantMiddleware(
  resolver: BranchResolver,
  pool: TenantPrismaPool,
): RequestHandler {
  const multiBranch = Boolean(env.CONTROL_DATABASE_URL)
  const fallback = defaultBranchRecord()

  return (req: Request, res: Response, next: NextFunction): void => {
    if (isExempt(req.path)) {
      next()
      return
    }

    const forwarded = req.headers['x-forwarded-host']
    const rawHost = typeof forwarded === 'string' ? forwarded : req.headers.host

    const proceed = (branch: BranchRecord | null): void => {
      if (!branch) {
        reject(res, 404, 'unknown_branch', 'Филиал с таким адресом не найден. Проверьте ссылку.')
        return
      }
      if (branch.status !== 'ACTIVE') {
        const pending = branch.status === 'PROVISIONING' || branch.status === 'PENDING_ACTIVATION'
        reject(
          res,
          503,
          pending ? 'branch_not_activated' : 'branch_unavailable',
          pending
            ? 'Филиал ещё не активирован. Обратитесь к администратору платформы.'
            : 'Филиал временно недоступен.',
        )
        return
      }

      const prisma = pool.get(branch)
      runWithTenant(
        { branchId: branch.id, slug: branch.slug, domain: branch.domain, prisma },
        () => next(),
      )
    }

    if (!multiBranch) {
      proceed(fallback)
      return
    }

    resolver
      .resolve(typeof rawHost === 'string' ? rawHost : undefined)
      .then(proceed)
      .catch((error: unknown) => {
        reject(
          res,
          503,
          'branch_lookup_failed',
          `Не удалось определить филиал: ${error instanceof Error ? error.message : 'ошибка реестра'}`,
        )
      })
  }
}
