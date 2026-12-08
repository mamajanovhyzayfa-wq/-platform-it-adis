import { Logger } from '@nestjs/common'
import { env } from '../config/env.js'
import { normalizeHost, type BranchLookup, type BranchRecord } from './branch-resolver.js'

const logger = new Logger('BranchRegistry')

/** Филиал по умолчанию: режим одного домена (до включения control-БД). */
export function defaultBranchRecord(): BranchRecord {
  return {
    id: env.DEFAULT_BRANCH_ID,
    slug: env.DEFAULT_BRANCH_ID,
    name: 'ITadis',
    domain: normalizeHost(env.APP_ORIGIN) || 'localhost',
    domainAliases: [],
    databaseUrl: env.DATABASE_URL,
    storagePrefix: `branches/${env.DEFAULT_BRANCH_ID}/`,
    status: 'ACTIVE',
    locale: 'ru',
    timezone: 'Asia/Bishkek',
  }
}

/**
 * Подключение к control-БД создаётся лениво: в однодомном режиме
 * (CONTROL_DATABASE_URL не задан) оно не нужно вовсе.
 */
type ControlClient = import('../generated/control/index.js').PrismaClient
let control: ControlClient | null = null

async function controlClient(): Promise<ControlClient | null> {
  if (!env.CONTROL_DATABASE_URL) return null
  if (control) return control
  const { PrismaClient } = await import('../generated/control/index.js')
  control = new PrismaClient({ log: ['error'] })
  return control
}

/** Ищет филиал по домену в реестре control-БД. */
export const lookupBranch: BranchLookup = async (host) => {
  const client = await controlClient()
  if (!client) return null

  const branch = await client.branch.findFirst({
    where: { OR: [{ domain: host }, { domainAliases: { has: host } }] },
  })
  if (!branch) return null

  return {
    id: branch.id,
    slug: branch.slug,
    name: branch.name,
    domain: branch.domain,
    domainAliases: branch.domainAliases,
    databaseUrl: branch.databaseUrl,
    storagePrefix: branch.storagePrefix,
    status: branch.status,
    locale: branch.locale,
    timezone: branch.timezone,
  }
}

export async function closeControlClient(): Promise<void> {
  if (!control) return
  const client = control
  control = null
  await client.$disconnect().catch((error: unknown) => {
    logger.warn(`Не удалось закрыть control-БД: ${error instanceof Error ? error.message : String(error)}`)
  })
}
