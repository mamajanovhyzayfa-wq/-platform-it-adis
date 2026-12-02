import { Inject, Injectable } from '@nestjs/common'
import { Prisma, type PaymentStatus } from '@prisma/client'
import { z } from 'zod'
import { notFound } from '../../../lib/errors.js'
import { writeAudit } from '../../../lib/audit.js'
import { PrismaService } from '../../prisma/prisma.service.js'

/**
 * Тарифы платформы: сумма всегда считается на сервере по slug.
 * Клиент не может прислать свою цену — иначе оплата была бы договорной.
 */
export const PLANS = {
  basic: { name: 'Базовый', amount: 990 },
  pro: { name: 'Продвинутый', amount: 1990 },
  premium: { name: 'Премиум', amount: 3490 },
} as const

export type PlanSlug = keyof typeof PLANS

const planSlugs = Object.keys(PLANS) as [PlanSlug, ...PlanSlug[]]

/** Телефон принимаем в привычных форматах, но храним только цифры и ведущий «+». */
const phoneSchema = z
  .string()
  .trim()
  .min(9, 'Укажите телефон')
  .max(24, 'Телефон слишком длинный')
  .transform((value) => value.replace(/[^\d+]/g, ''))
  .refine((value) => /^\+?\d{9,15}$/.test(value), 'Телефон должен содержать 9–15 цифр')

export const paymentCreateSchema = z
  .object({
    plan: z.enum(planSlugs, { message: 'Неизвестный тариф' }),
    name: z.string().trim().min(2, 'Минимум 2 символа').max(80, 'Не больше 80 символов'),
    phone: phoneSchema,
    email: z.union([z.string().trim().email('Некорректный email').max(160), z.literal('')]).optional(),
    comment: z.string().trim().max(1000, 'Не больше 1000 символов').optional(),
    consent: z.boolean().refine((value) => value, 'Нужно согласие на обработку данных'),
  })
  .strict()

export const paymentsQuerySchema = z
  .object({
    status: z.enum(['NEW', 'CONTACTED', 'PAID', 'CANCELED']).optional(),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict()

export const paymentUpdateSchema = z
  .object({
    status: z.enum(['CONTACTED', 'PAID', 'CANCELED'], { message: 'Недопустимый статус оплаты' }),
  })
  .strict()

export type PaymentCreateInput = z.infer<typeof paymentCreateSchema>
export type PaymentsQuery = z.infer<typeof paymentsQuerySchema>
export type PaymentUpdateInput = z.infer<typeof paymentUpdateSchema>

export interface PaymentCard {
  id: string
  planSlug: string
  planName: string
  amount: number
  currency: string
  status: PaymentStatus
  name: string
  phone: string
  email: string | null
  comment: string | null
  processedAt: string | null
  processedBy: { id: string; firstName: string; lastName: string } | null
  createdAt: string
}

const paymentInclude = {
  processedBy: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.PaymentInclude

type PaymentRow = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>

function toCard(payment: PaymentRow): PaymentCard {
  return {
    id: payment.id,
    planSlug: payment.planSlug,
    planName: payment.planName,
    amount: payment.amount,
    currency: payment.currency,
    status: payment.status,
    name: payment.name,
    phone: payment.phone,
    email: payment.email,
    comment: payment.comment,
    processedAt: payment.processedAt?.toISOString() ?? null,
    processedBy: payment.processedBy,
    createdAt: payment.createdAt.toISOString(),
  }
}

/**
 * Заявки на оплату тарифов.
 *
 * Публичный `create` — единственная точка входа с лендинга, ограничена лимитом
 * запросов на уровне контроллера. Просмотр и смена статуса — только администратор;
 * каждое изменение статуса пишется в журнал аудита.
 */
@Injectable()
export class PaymentsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async create(input: PaymentCreateInput) {
    const plan = PLANS[input.plan]

    const payment = await this.prisma.client.payment.create({
      data: {
        planSlug: input.plan,
        planName: plan.name,
        amount: plan.amount,
        name: input.name,
        phone: input.phone,
        email: input.email?.trim() ? input.email.trim().toLowerCase() : null,
        comment: input.comment?.trim() || null,
        consentAt: new Date(),
      },
      select: { id: true, status: true, planSlug: true, planName: true, amount: true, currency: true },
    })

    await writeAudit({
      action: 'payment.created',
      entity: 'Payment',
      entityId: payment.id,
      metadata: { plan: input.plan, amount: plan.amount },
    })

    return payment
  }

  async list(query: PaymentsQuery) {
    const where: Prisma.PaymentWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { phone: { contains: query.search } },
              { email: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    }

    const [total, items] = await Promise.all([
      this.prisma.client.payment.count({ where }),
      this.prisma.client.payment.findMany({
        where,
        include: paymentInclude,
        orderBy: [{ createdAt: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ])

    return {
      items: items.map(toCard),
      total,
      page: query.page,
      limit: query.limit,
    }
  }

  async updateStatus(id: string, input: PaymentUpdateInput, actorId: string): Promise<PaymentCard> {
    const payment = await this.prisma.client.payment.findUnique({ where: { id }, select: { id: true } })
    if (!payment) throw notFound('Заявка на оплату не найдена')

    const updated = await this.prisma.client.payment.update({
      where: { id },
      data: {
        status: input.status,
        processedById: actorId,
        processedAt: new Date(),
      },
      include: paymentInclude,
    })

    await writeAudit({
      actorId,
      action: 'payment.status.updated',
      entity: 'Payment',
      entityId: id,
      metadata: { status: input.status },
    })

    return toCard(updated)
  }
}
