import { AsyncLocalStorage } from 'node:async_hooks'
import type { PrismaClient } from '@prisma/client'
import { env } from '../config/env.js'
import { forbidden } from '../lib/errors.js'

/**
 * Контекст арендатора для текущего запроса.
 *
 * Филиал определяется только по домену (Host). Все запросы к БД идут через
 * клиент из этого контекста, поэтому данные одного филиала физически не могут
 * попасть в ответ другому: у них разные базы и разные PrismaClient.
 */
export interface TenantStore {
  branchId: string
  slug: string
  domain: string
  /** Клиент БД филиала; в однодомном режиме — общий клиент приложения. */
  prisma: PrismaClient
}

const storage = new AsyncLocalStorage<TenantStore>()

export function runWithTenant<T>(store: TenantStore, fn: () => T): T {
  return storage.run(store, fn)
}

export function currentTenant(): TenantStore | undefined {
  return storage.getStore()
}

/** Идентификатор филиала для токена: в однодомном режиме — DEFAULT_BRANCH_ID. */
export function currentBranchId(): string {
  return currentTenant()?.branchId ?? env.DEFAULT_BRANCH_ID
}

/**
 * Access-токен содержит `bid` — филиал, в котором он выдан. Токен, выданный
 * в другом филиале, не действует: даже при совпадении домена это признак
 * подмены (скопированный токен, чужой бэкенд, ошибка конфигурации).
 */
export function assertTokenBranch(tokenBranchId: string | undefined): void {
  const tenant = currentTenant()
  if (!tokenBranchId || !tenant) return
  if (tokenBranchId !== tenant.branchId) {
    throw forbidden('Токен выдан в другом филиале. Войдите заново на странице своего филиала.')
  }
}
