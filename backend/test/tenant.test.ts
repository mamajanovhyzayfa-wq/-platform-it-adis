import { describe, expect, it } from 'vitest'
import type { PrismaClient } from '@prisma/client'
import {
  BranchResolver,
  matchBranch,
  normalizeHost,
  type BranchRecord,
} from '../src/tenant/branch-resolver.js'
import { assertTokenBranch, runWithTenant } from '../src/tenant/tenant-context.js'

function branch(overrides: Partial<BranchRecord> = {}): BranchRecord {
  return {
    id: 'b1',
    slug: 'b1',
    name: 'Филиал 1',
    domain: 'b1.itadis.kg',
    domainAliases: [],
    databaseUrl: 'postgresql://localhost/b1',
    storagePrefix: 'branches/b1/',
    status: 'ACTIVE',
    locale: 'ru',
    timezone: 'Asia/Bishkek',
    ...overrides,
  }
}

const fakePrisma = {} as PrismaClient

describe('normalizeHost', () => {
  it('убирает порт, схему, завершающую точку и www', () => {
    expect(normalizeHost('https://WWW.B1.ITadis.kg:8443/')).toBe('b1.itadis.kg')
    expect(normalizeHost('b1.itadis.kg.')).toBe('b1.itadis.kg')
    expect(normalizeHost('b1.itadis.kg:3000')).toBe('b1.itadis.kg')
  })

  it('берёт первый хост из списка X-Forwarded-Host', () => {
    expect(normalizeHost('b1.itadis.kg, proxy.local')).toBe('b1.itadis.kg')
  })

  it('сохраняет IP-адрес и пустое значение', () => {
    expect(normalizeHost('84.75.243.44')).toBe('84.75.243.44')
    expect(normalizeHost(undefined)).toBe('')
    expect(normalizeHost('   ')).toBe('')
  })
})

describe('matchBranch', () => {
  it('находит филиал по основному домену и алиасу', () => {
    const branches = [branch(), branch({ id: 'b2', slug: 'b2', domain: 'b2.itadis.kg', domainAliases: ['old.b2.kg'] })]
    expect(matchBranch('b1.itadis.kg', branches)?.id).toBe('b1')
    expect(matchBranch('old.b2.kg', branches)?.id).toBe('b2')
    expect(matchBranch('unknown.kg', branches)).toBeNull()
  })
})

describe('BranchResolver', () => {
  it('кеширует ответ и не повторяет запрос в реестр', async () => {
    let calls = 0
    const resolver = new BranchResolver(async (host) => {
      calls += 1
      return host === 'b1.itadis.kg' ? branch() : null
    }, 60_000)

    expect((await resolver.resolve('b1.itadis.kg'))?.id).toBe('b1')
    expect((await resolver.resolve('www.b1.itadis.kg'))?.id).toBe('b1')
    await resolver.resolve('unknown.kg')
    await resolver.resolve('unknown.kg')
    expect(calls).toBe(2)
  })

  it('invalidate сбрасывает кеш домена', async () => {
    let status: BranchRecord['status'] = 'PENDING_ACTIVATION'
    const resolver = new BranchResolver(async () => branch({ status }), 60_000)

    expect((await resolver.resolve('b1.itadis.kg'))?.status).toBe('PENDING_ACTIVATION')
    status = 'ACTIVE'
    resolver.invalidate('b1.itadis.kg')
    expect((await resolver.resolve('b1.itadis.kg'))?.status).toBe('ACTIVE')
  })
})

describe('изоляция филиалов в токене', () => {
  it('отклоняет токен другого филиала', () => {
    runWithTenant({ branchId: 'b2', slug: 'b2', domain: 'b2.itadis.kg', prisma: fakePrisma }, () => {
      expect(() => assertTokenBranch('b1')).toThrowError(/другом филиале/)
      expect(() => assertTokenBranch('b2')).not.toThrow()
    })
  })

  it('не трогает токены без привязки к филиалу и запросы без арендатора', () => {
    runWithTenant({ branchId: 'b2', slug: 'b2', domain: 'b2.itadis.kg', prisma: fakePrisma }, () => {
      expect(() => assertTokenBranch(undefined)).not.toThrow()
    })
    expect(() => assertTokenBranch('b1')).not.toThrow()
  })
})
