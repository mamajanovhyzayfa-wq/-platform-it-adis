import { randomBytes } from 'node:crypto'
import { Inject, Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { badRequest, notFound } from '../../../lib/errors.js'
import { writeAudit } from '../../../lib/audit.js'
import { hashPassword } from '../../../lib/security.js'
import { PrismaService } from '../../prisma/prisma.service.js'

export const managerStudentsQuerySchema = z
  .object({
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict()

/** Лид, который менеджер заводит вручную после звонка или визита. */
export const managerLeadCreateSchema = z
  .object({
    name: z.string().trim().min(2, 'Минимум 2 символа').max(80, 'Не больше 80 символов'),
    phone: z
      .string()
      .trim()
      .min(9, 'Укажите телефон')
      .max(24, 'Телефон слишком длинный')
      .transform((value) => value.replace(/[^\d+]/g, ''))
      .refine((value) => /^\+?\d{9,15}$/.test(value), 'Телефон должен содержать 9–15 цифр'),
    audience: z.enum(['STUDENT', 'PARENT', 'PARTNER']).default('STUDENT'),
    message: z.string().trim().max(1000, 'Не больше 1000 символов').optional(),
  })
  .strict()

export const managerTicketsQuerySchema = z
  .object({
    status: z.enum(['OPEN', 'IN_PROGRESS', 'CLOSED', 'ALL']).default('OPEN'),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict()

export const managerTicketUpdateSchema = z
  .object({
    status: z.enum(['IN_PROGRESS', 'CLOSED']),
    answer: z.string().trim().max(2000).optional(),
  })
  .strict()

export const managerShopOrdersQuerySchema = z
  .object({
    status: z.enum(['NEW', 'APPROVED', 'ISSUED', 'REJECTED', 'ALL']).default('NEW'),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict()

/** Зачисление заявки на конкретный курс: курс выбирает менеджер в кабинете. */
export const managerEnrollSchema = z
  .object({
    courseId: z.string().uuid('Некорректный идентификатор курса'),
  })
  .strict()

export type ManagerStudentsQuery = z.infer<typeof managerStudentsQuerySchema>
export type ManagerLeadCreateInput = z.infer<typeof managerLeadCreateSchema>
export type ManagerTicketsQuery = z.infer<typeof managerTicketsQuerySchema>
export type ManagerTicketUpdateInput = z.infer<typeof managerTicketUpdateSchema>
export type ManagerShopOrdersQuery = z.infer<typeof managerShopOrdersQuerySchema>
export type ManagerEnrollInput = z.infer<typeof managerEnrollSchema>

/** Начало и конец текущих суток в часовом поясе сервера. */
function dayRange(now = new Date()) {
  const from = new Date(now)
  from.setHours(0, 0, 0, 0)
  const to = new Date(from)
  to.setDate(to.getDate() + 1)
  return { from, to }
}

/** Временный пароль для ученика, которого зачислили по заявке с лендинга. */
function generateTempPassword(): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from(randomBytes(10), (byte) => alphabet[byte % alphabet.length]).join('')
}

const ticketSelect = {
  id: true,
  subject: true,
  message: true,
  status: true,
  answer: true,
  closedAt: true,
  createdAt: true,
  user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
} satisfies Prisma.SupportTicketSelect

type TicketRow = Prisma.SupportTicketGetPayload<{ select: typeof ticketSelect }>

function toTicketCard(ticket: TicketRow) {
  return {
    id: ticket.id,
    subject: ticket.subject,
    message: ticket.message,
    status: ticket.status,
    answer: ticket.answer,
    closedAt: ticket.closedAt?.toISOString() ?? null,
    createdAt: ticket.createdAt.toISOString(),
    student: {
      id: ticket.user.id,
      name: `${ticket.user.firstName} ${ticket.user.lastName}`.trim(),
      email: ticket.user.email,
      phone: ticket.user.phone,
    },
  }
}

/**
 * Операционный кабинет менеджера.
 *
 * Менеджер видит организационный контур филиала: заявки, учеников, занятия
 * и загрузку преподавателей. Финансовая аналитика и управление ролями сюда
 * не входят — это право администратора.
 */
@Injectable()
export class ManagerService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async overview() {
    const now = new Date()
    const { from, to } = dayRange(now)

    const [students, teachers, activeCourses, newLeads, lessonsToday, pendingHomework, attendanceToday, recentLeads, upcoming] =
      await Promise.all([
        this.prisma.client.user.count({ where: { role: 'STUDENT', isActive: true, deletedAt: null } }),
        this.prisma.client.user.count({ where: { role: 'TEACHER', isActive: true, deletedAt: null } }),
        this.prisma.client.course.count({ where: { status: 'ACTIVE' } }),
        this.prisma.client.lead.count({ where: { status: 'NEW' } }),
        this.prisma.client.schedule.count({
          where: { startsAt: { gte: from, lt: to }, status: { not: 'CANCELLED' } },
        }),
        this.prisma.client.homeworkSubmission.count({ where: { status: 'SUBMITTED' } }),
        this.prisma.client.attendance.count({ where: { joinedAt: { gte: from, lt: to } } }),
        this.prisma.client.lead.findMany({
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: {
            id: true,
            name: true,
            phone: true,
            audience: true,
            status: true,
            createdAt: true,
          },
        }),
        this.prisma.client.schedule.findMany({
          where: { startsAt: { gte: now }, status: 'SCHEDULED' },
          orderBy: { startsAt: 'asc' },
          take: 5,
          select: {
            id: true,
            title: true,
            startsAt: true,
            endsAt: true,
            course: { select: { id: true, title: true } },
          },
        }),
      ])

    return {
      stats: {
        students,
        teachers,
        activeCourses,
        newLeads,
        lessonsToday,
        pendingHomework,
        attendanceToday,
      },
      recentLeads: recentLeads.map((lead) => ({ ...lead, createdAt: lead.createdAt.toISOString() })),
      upcoming: upcoming.map((lesson) => ({
        ...lesson,
        startsAt: lesson.startsAt.toISOString(),
        endsAt: lesson.endsAt.toISOString(),
      })),
      generatedAt: now.toISOString(),
    }
  }

  async students(query: ManagerStudentsQuery) {
    const where: Prisma.UserWhereInput = {
      role: 'STUDENT',
      deletedAt: null,
      ...(query.search
        ? {
            OR: [
              { firstName: { contains: query.search, mode: 'insensitive' } },
              { lastName: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
              { phone: { contains: query.search } },
            ],
          }
        : {}),
    }

    const [total, items] = await Promise.all([
      this.prisma.client.user.count({ where }),
      this.prisma.client.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
          avatarUrl: true,
          isActive: true,
          lastLoginAt: true,
          createdAt: true,
          studentProfile: { select: { gradeLevel: true } },
          coinBalance: { select: { balance: true } },
          enrollments: {
            where: { status: 'ACTIVE' },
            select: { progress: true, course: { select: { id: true, title: true } } },
          },
        },
      }),
    ])

    return {
      items: items.map((student) => ({
        id: student.id,
        firstName: student.firstName,
        lastName: student.lastName,
        email: student.email,
        phone: student.phone,
        avatarUrl: student.avatarUrl,
        isActive: student.isActive,
        gradeLevel: student.studentProfile?.gradeLevel ?? null,
        coinBalance: student.coinBalance?.balance ?? 0,
        courses: student.enrollments.map((enrollment) => ({
          id: enrollment.course.id,
          title: enrollment.course.title,
          progress: enrollment.progress,
        })),
        lastLoginAt: student.lastLoginAt?.toISOString() ?? null,
        createdAt: student.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      limit: query.limit,
      pages: Math.max(1, Math.ceil(total / query.limit)),
    }
  }

  /** Лид, принятый менеджером по телефону или при визите: источник WALK_IN. */
  async createLead(input: ManagerLeadCreateInput, actorId: string) {
    const lead = await this.prisma.client.lead.create({
      data: {
        name: input.name,
        phone: input.phone,
        audience: input.audience,
        message: input.message?.trim() || null,
        consentAt: new Date(),
        source: 'WALK_IN',
      },
      select: {
        id: true,
        name: true,
        phone: true,
        email: true,
        audience: true,
        message: true,
        status: true,
        source: true,
        createdAt: true,
      },
    })

    await writeAudit({
      actorId,
      action: 'lead.created',
      entity: 'Lead',
      entityId: lead.id,
      metadata: { source: 'WALK_IN', audience: input.audience },
    })

    return { ...lead, createdAt: lead.createdAt.toISOString() }
  }

  /** Обращения учеников: по умолчанию открытые, чтобы ничего не потерялось. */
  async tickets(query: ManagerTicketsQuery) {
    const where: Prisma.SupportTicketWhereInput = query.status === 'ALL' ? {} : { status: query.status }

    const [total, openCount, items] = await Promise.all([
      this.prisma.client.supportTicket.count({ where }),
      this.prisma.client.supportTicket.count({ where: { status: 'OPEN' } }),
      this.prisma.client.supportTicket.findMany({
        where,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        take: query.limit,
        select: ticketSelect,
      }),
    ])

    return { items: items.map(toTicketCard), total, openCount }
  }

  /** Взять обращение в работу или закрыть его; ответ сохраняется вместе со статусом. */
  async updateTicket(id: string, input: ManagerTicketUpdateInput, actorId: string) {
    const ticket = await this.prisma.client.supportTicket.findUnique({
      where: { id },
      select: { id: true, status: true, answer: true },
    })
    if (!ticket) throw notFound('Обращение не найдено')
    if (ticket.status === 'CLOSED') throw badRequest('Обращение уже закрыто')

    const closed = input.status === 'CLOSED'
    const updated = await this.prisma.client.supportTicket.update({
      where: { id },
      data: {
        status: input.status,
        answer: input.answer?.trim() || ticket.answer,
        closedAt: closed ? new Date() : null,
        closedById: closed ? actorId : null,
      },
      select: ticketSelect,
    })

    await writeAudit({
      actorId,
      action: 'support.ticket.status',
      entity: 'SupportTicket',
      entityId: id,
      metadata: { before: ticket.status, after: input.status },
    })

    return toTicketCard(updated)
  }

  /** Заказы магазина: менеджер выдаёт награду и видит очередь. */
  async shopOrders(query: ManagerShopOrdersQuery) {
    const where: Prisma.ShopOrderWhereInput = query.status === 'ALL' ? {} : { status: query.status }

    const [total, newCount, items] = await Promise.all([
      this.prisma.client.shopOrder.count({ where }),
      this.prisma.client.shopOrder.count({ where: { status: 'NEW' } }),
      this.prisma.client.shopOrder.findMany({
        where,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        take: query.limit,
        select: {
          id: true,
          status: true,
          comment: true,
          createdAt: true,
          updatedAt: true,
          product: { select: { id: true, title: true, category: true, priceCoins: true } },
          user: { select: { id: true, firstName: true, lastName: true, email: true } },
        },
      }),
    ])

    return {
      items: items.map((order) => ({
        id: order.id,
        status: order.status,
        comment: order.comment,
        createdAt: order.createdAt.toISOString(),
        updatedAt: order.updatedAt.toISOString(),
        product: order.product,
        student: {
          id: order.user.id,
          name: `${order.user.firstName} ${order.user.lastName}`.trim(),
          email: order.user.email,
        },
      })),
      total,
      newCount,
    }
  }

  /** Отметка «Выдано»: ученик получает уведомление, действие попадает в аудит. */
  async issueShopOrder(id: string, actorId: string) {
    const order = await this.prisma.client.shopOrder.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        userId: true,
        product: { select: { title: true } },
      },
    })
    if (!order) throw notFound('Заявка магазина не найдена')
    if (order.status === 'REJECTED') throw badRequest('Отклонённую заявку нельзя выдать')
    if (order.status === 'ISSUED') return { id: order.id, status: 'ISSUED' as const }

    await this.prisma.client.shopOrder.update({
      where: { id },
      data: { status: 'ISSUED', processedById: actorId },
    })
    await this.prisma.client.notification.create({
      data: {
        userId: order.userId,
        type: 'SHOP_ORDER',
        title: 'Награда выдана',
        body: `«${order.product.title}»`,
      },
    })
    await writeAudit({
      actorId,
      action: 'shop.order.issued',
      entity: 'ShopOrder',
      entityId: id,
      metadata: { before: order.status, after: 'ISSUED' },
    })

    return { id: order.id, status: 'ISSUED' as const }
  }

  /**
   * Зачисление заявки на курс.
   *
   * Если ученика с таким телефоном или email ещё нет, аккаунт создаётся здесь же:
   * роль STUDENT, профиль, баланс и запись на курс в одной транзакции. Временный
   * пароль возвращается менеджеру один раз — передать его ученику.
   */
  async enrollApplication(id: string, input: ManagerEnrollInput, actorId: string) {
    const application = await this.prisma.client.application.findUnique({
      where: { id },
      select: { id: true, type: true, status: true, name: true, phone: true, email: true },
    })
    if (!application) throw notFound('Заявка не найдена')
    if (application.type !== 'STUDY') throw badRequest('Зачислить на курс можно только заявку на учёбу')
    if (application.status === 'REJECTED') throw badRequest('Отклонённую заявку нельзя зачислить')

    const course = await this.prisma.client.course.findUnique({
      where: { id: input.courseId },
      select: { id: true, title: true, status: true },
    })
    if (!course) throw notFound('Курс не найден')
    if (course.status !== 'ACTIVE') throw badRequest('Зачислить можно только на опубликованный курс')

    const email = application.email ?? `${application.phone.replace(/\D/g, '')}@students.itadis.kg`
    const existing = await this.prisma.client.user.findFirst({
      where: { OR: [{ email }, { phone: application.phone }] },
      select: { id: true, role: true, email: true },
    })

    let studentId: string
    let tempPassword: string | null = null
    let accountCreated = false

    if (existing) {
      if (existing.role !== 'STUDENT') {
        throw badRequest('Телефон или email заявки привязаны к сотруднику — зачисление невозможно')
      }
      studentId = existing.id

      await this.prisma.client.$transaction([
        this.prisma.client.courseEnrollment.upsert({
          where: { courseId_studentId: { courseId: course.id, studentId } },
          update: { status: 'ACTIVE' },
          create: { courseId: course.id, studentId, status: 'ACTIVE' },
        }),
        this.prisma.client.application.update({
          where: { id },
          data: { status: 'ACCEPTED', processedById: actorId, processedAt: new Date() },
        }),
      ])
    } else {
      tempPassword = generateTempPassword()
      const passwordHash = await hashPassword(tempPassword)
      const [firstName, ...rest] = application.name.trim().split(/\s+/)

      studentId = await this.prisma.client.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email,
            phone: application.phone,
            passwordHash,
            firstName: firstName || application.name,
            lastName: rest.join(' ') || 'Ученик',
            role: 'STUDENT',
            emailVerifiedAt: new Date(),
            profile: { create: {} },
            studentProfile: { create: {} },
            coinBalance: { create: { balance: 0 } },
          },
          select: { id: true },
        })

        await tx.courseEnrollment.create({
          data: { courseId: course.id, studentId: user.id, status: 'ACTIVE' },
        })
        await tx.application.update({
          where: { id },
          data: { status: 'ACCEPTED', processedById: actorId, processedAt: new Date() },
        })

        return user.id
      })
      accountCreated = true
    }

    await writeAudit({
      actorId,
      action: 'application.enrolled',
      entity: 'Application',
      entityId: id,
      metadata: { courseId: course.id, studentId, accountCreated },
    })

    return {
      applicationId: id,
      course: { id: course.id, title: course.title },
      student: {
        id: studentId,
        name: application.name,
        email: existing?.email ?? email,
        phone: application.phone,
        accountCreated,
        tempPassword,
      },
    }
  }

  /** Курсы для выбора при зачислении: только опубликованные. */
  async enrollmentCourses() {
    const items = await this.prisma.client.course.findMany({
      where: { status: 'ACTIVE' },
      orderBy: { title: 'asc' },
      select: { id: true, title: true, level: true },
    })
    return { items }
  }
}
