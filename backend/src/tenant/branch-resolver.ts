import { env } from '../config/env.js'

/** Запись реестра филиалов, нужная резолверу. */
export interface BranchRecord {
  id: string
  slug: string
  name: string
  domain: string
  domainAliases: string[]
  databaseUrl: string
  storagePrefix: string
  status: 'PROVISIONING' | 'PENDING_ACTIVATION' | 'ACTIVE' | 'SUSPENDED' | 'FAILED'
  locale: string
  timezone: string
}

/**
 * Приводит значение Host к каноническому домену: без порта, схемы, завершающей
 * точки и префикса www, в нижнем регистре. IP-адрес остаётся как есть.
 */
export function normalizeHost(raw: string | undefined): string {
  if (!raw) return ''
  let host = raw.trim().toLowerCase()
  const comma = host.indexOf(',')
  if (comma !== -1) host = host.slice(0, comma)
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
  host = host.split('/')[0] ?? ''
  host = host.replace(/:\d+$/, '')
  host = host.replace(/\.$/, '')
  if (host.startsWith('www.')) host = host.slice(4)
  return host
}

/** Находит филиал по домену или одному из дополнительных доменов. */
export function matchBranch(host: string, branches: BranchRecord[]): BranchRecord | null {
  if (!host) return null
  return (
    branches.find((branch) => branch.domain === host) ??
    branches.find((branch) => branch.domainAliases.includes(host)) ??
    null
  )
}

export type BranchLookup = (host: string) => Promise<BranchRecord | null>

interface CacheEntry {
  branch: BranchRecord | null
  expiresAt: number
}

/**
 * Резолвер филиала с коротким кешем.
 *
 * Кешируются и отрицательные ответы: поток случайных Host не должен каждый раз
 * бить в control-БД. Кеш живёт в процессе, поэтому изменение реестра
 * подхватывается максимум через BRANCH_CACHE_TTL_MS (или через invalidate).
 */
export class BranchResolver {
  private readonly cache = new Map<string, CacheEntry>()

  constructor(
    private readonly lookup: BranchLookup,
    private readonly ttlMs: number = env.BRANCH_CACHE_TTL_MS,
  ) {}

  async resolve(rawHost: string | undefined): Promise<BranchRecord | null> {
    const host = normalizeHost(rawHost)
    if (!host) return null

    const cached = this.cache.get(host)
    if (cached && cached.expiresAt > Date.now()) return cached.branch

    const branch = await this.lookup(host)
    this.cache.set(host, { branch, expiresAt: Date.now() + this.ttlMs })
    return branch
  }

  invalidate(host?: string): void {
    if (host === undefined) {
      this.cache.clear()
      return
    }
    this.cache.delete(normalizeHost(host))
  }
}
