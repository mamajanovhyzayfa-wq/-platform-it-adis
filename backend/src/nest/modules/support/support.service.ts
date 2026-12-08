import { Inject, Injectable } from '@nestjs/common'
import { z } from 'zod'
import { PrismaService } from '../../prisma/prisma.service.js'

/** Простое обращение ученика: тема и текст, без вложений и категорий. */
export const ticketCreateSchema = z
  .object({
    subject: z.string().trim().min(3, 'Тема — не короче 3 символов').max(160, 'Не больше 160 символов'),
    message: z.string().trim().min(10, 'Опишите вопрос подробнее').max(4000, 'Не больше 4000 символов'),
  })
  .strict()

export type TicketCreateInput = z.infer<typeof ticketCreateSchema>

/**
 * Обращения учеников в поддержку.
 *
 * Ученик создаёт обращение и видит только свои; очередь и закрытие —
 * в кабинете менеджера (`/api/manager/tickets`).
 */
@Injectable()
export class SupportService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async create(input: TicketCreateInput, userId: string) {
    const ticket = await this.prisma.client.supportTicket.create({
      data: { userId, subject: input.subject, message: input.message },
      select: { id: true, subject: true, message: true, status: true, createdAt: true },
    })

    return { ...ticket, createdAt: ticket.createdAt.toISOString() }
  }

  async my(userId: string) {
    const items = await this.prisma.client.supportTicket.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: {
        id: true,
        subject: true,
        message: true,
        status: true,
        answer: true,
        closedAt: true,
        createdAt: true,
      },
    })

    return {
      items: items.map((ticket) => ({
        ...ticket,
        closedAt: ticket.closedAt?.toISOString() ?? null,
        createdAt: ticket.createdAt.toISOString(),
      })),
    }
  }
}
