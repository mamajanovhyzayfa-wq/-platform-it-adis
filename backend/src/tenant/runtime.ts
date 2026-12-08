import { BranchResolver } from './branch-resolver.js'
import { lookupBranch } from './branch-registry.js'
import { TenantPrismaPool } from './tenant-pool.js'

/** Резолвер домена → филиал (кеширует ответы control-БД). */
export const branchResolver = new BranchResolver(lookupBranch)

/** Пул PrismaClient по БД филиалов. */
export const tenantPool = new TenantPrismaPool()
