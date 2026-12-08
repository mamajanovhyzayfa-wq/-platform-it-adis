import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { prisma } from '../../lib/prisma.js'
import { currentTenant } from '../../tenant/tenant-context.js'

/**
 * Доступ к БД текущего запроса.
 *
 * Возвращает клиент филиала из tenant-контекста (у каждого филиала своя БД),
 * а вне запроса или в однодомном режиме — общий клиент приложения. Прямого
 * `new PrismaClient()` в сервисах нет: иначе запрос мог бы уйти в чужую БД.
 */
@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name)

  get client(): PrismaClient {
    return currentTenant()?.prisma ?? prisma
  }

  async onModuleInit(): Promise<void> {
    await prisma.$connect()
    this.logger.log('Подключение к PostgreSQL установлено')
  }

  async onModuleDestroy(): Promise<void> {
    await prisma.$disconnect()
  }
}
