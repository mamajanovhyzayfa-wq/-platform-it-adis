import { Logger } from '@nestjs/common'
import { PrismaClient } from '@prisma/client'
import { env } from '../config/env.js'
import { prisma as defaultClient } from '../lib/prisma.js'
import type { BranchRecord } from './branch-resolver.js'

interface PoolEntry {
  client: PrismaClient
  lastUsed: number
  databaseUrl: string
}

/**
 * Пул PrismaClient по филиалам.
 *
 * Один backend обслуживает все филиалы, но соединения открываются только к БД
 * тех филиалов, которые реально получают трафик. Размер пула ограничен
 * TENANT_POOL_MAX; при переполнении вытесняется клиент, который дольше всех
 * не использовался (LRU), его соединения закрываются.
 */
export class TenantPrismaPool {
  private readonly logger = new Logger(TenantPrismaPool.name)
  private readonly entries = new Map<string, PoolEntry>()

  constructor(private readonly maxClients: number = env.TENANT_POOL_MAX) {}

  /** Клиент БД филиала. Для БД по умолчанию возвращается общий клиент. */
  get(branch: BranchRecord): PrismaClient {
    if (branch.databaseUrl === env.DATABASE_URL) {
      this.touch(branch.id, defaultClient, branch.databaseUrl)
      return defaultClient
    }

    const existing = this.entries.get(branch.id)
    if (existing && existing.databaseUrl === branch.databaseUrl) {
      existing.lastUsed = Date.now()
      return existing.client
    }
    if (existing) {
      // Строка подключения филиала изменилась (переезд БД) — старый пул закрываем.
      void existing.client.$disconnect().catch(() => undefined)
      this.entries.delete(branch.id)
    }

    const client = new PrismaClient({
      datasources: { db: { url: branch.databaseUrl } },
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    })
    this.touch(branch.id, client, branch.databaseUrl)
    this.evictIfNeeded()
    return client
  }

  /** Закрывает пулы филиалов (graceful shutdown). Общий клиент закрывает main. */
  async disconnectAll(): Promise<void> {
    const clients = [...this.entries.values()].map((entry) => entry.client)
    this.entries.clear()
    await Promise.all(clients.map((client) => client.$disconnect().catch(() => undefined)))
  }

  get size(): number {
    return this.entries.size
  }

  private touch(branchId: string, client: PrismaClient, databaseUrl: string): void {
    this.entries.set(branchId, { client, lastUsed: Date.now(), databaseUrl })
  }

  private evictIfNeeded(): void {
    while (this.entries.size > this.maxClients) {
      let oldestId: string | null = null
      let oldestAt = Number.POSITIVE_INFINITY
      for (const [id, entry] of this.entries) {
        if (entry.lastUsed < oldestAt) {
          oldestAt = entry.lastUsed
          oldestId = id
        }
      }
      if (!oldestId) return
      const evicted = this.entries.get(oldestId)
      this.entries.delete(oldestId)
      this.logger.log(`Пул филиалов переполнен: закрываем клиента ${oldestId}`)
      if (evicted && evicted.databaseUrl !== env.DATABASE_URL) {
        void evicted.client.$disconnect().catch(() => undefined)
      }
    }
  }
}
