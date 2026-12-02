import { Inject, Injectable, Logger } from '@nestjs/common'
import { Prisma, type ApplicationStatus, type ApplicationType, type RoleName } from '@prisma/client'
import { z } from 'zod'
import { badRequest, notFound } from '../../../lib/errors.js'
import { writeAudit } from '../../../lib/audit.js'
import { PrismaService } from '../../prisma/prisma.service.js'

/** Телефон принимаем в привычных форматах, но храним только цифры и ведущий «+». */
const phoneSchema = z
  .string()
  .trim()
  .min(9, 'Укажите телефон')
  .max(24, 'Телефон слишком длинный')
  .transform((value) => value.replace(/[^\d+]/g, ''))
  .refine((value) => /^\+?\d{9,15}$/.test(value), 'Телефон должен содержать 9–15 цифр')

const studyRoles = ['STUDENT', 'PARENT'] as const
const jobRoles = ['TEACHER', 'MANAGER', 'ADMIN'] as const

/** Заявка с лендинга: цель выбирается на первом шаге, роль зависит от цели. */
export const applicationCreateSchema = z
  .object({
    type: z.enum(['STUDY', 'JOB']),
    name: z.string().trim().min(2, 'Минимум 2 символа').max(80, 'Не больше 80 символов'),
    phone: phoneSchema,
    email: z.union([z.string().trim().email('Некорректный email').max(160), z.literal('')]).optional(),
    role: z.enum(['STUDENT', 'PARENT', 'TEACHER', 'MANAGER', 'ADMIN']),
    resumeUrl: z.union([z.string().trim().url('Укажите ссылку вида https://…').max(500), z.literal('')]).optional(),
    experience: z.string().trim().max(2000, 'Не больше 2000 символов').optional(),
    consent: z.boolean().refine((value) => value, 'Нужно согласие на обработку данных'),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.type === 'STUDY' && !(studyRoles as readonly string[]).includes(value.role)) {
      ctx.addIssue({ code: 'custom', path: ['role'], message: 'Для учёбы доступны роли «Ученик» и «Родитель»' })
    }
    if (value.type === 'JOB' && !(jobRoles as readonly string[]).includes(value.role)) {
      ctx.addIssue({ code: 'custom', path: ['role'], message: 'Для работы доступны роли «Преподаватель», «Менеджер» и «Администратор»' })
    }
    if (value.type === 'JOB' && !value.experience) {
      ctx.addIssue({ code: 'custom', path: ['experience'], message: 'Опишите опыт работы' })
    }
  })

export const applicationsQuerySchema = z
  .object({
    status: z.enum(['NEW', 'REVIEWING', 'ACCEPTED', 'REJECTED']).optional(),
    type: z.enum(['STUDY', 'JOB']).optional(),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict()

export const applicationUpdateSchema = z
  .object({ status: z.enum(['NEW', 'REVIEWING', 'ACCEPTED', 'REJECTED']) })
  .strict()

export type ApplicationCreateInput = z.infer<typeof applicationCreateSchema>
export type ApplicationsQuery = z.infer<typeof applicationsQuerySchema>
export type ApplicationUpdateInput = z.infer<typeof applicationUpdateSchema>

export interface ApplicationCard {
  id: string
  type: ApplicationType
  name: string
  phone: string
  email: string | null
  role: RoleName
  resumeUrl: string | null
  experience: string | null
  status: ApplicationStatus
  processedBy: { id: string; firstName: string; lastName: string } | null
  processedAt: string | null
  createdAt: string
}

const applicationInclude = {
  processedBy: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.ApplicationInclude

type ApplicationRow = Prisma.ApplicationGetPayload<{ include: typeof applicationInclude }>

function toCard(application: ApplicationRow): ApplicationCard {
  return {
    id: application.id,
    type: application.type,
    name: application.name,
    phone: application.phone,
    email: application.email,
    role: application.role,
    resumeUrl: application.resumeUrl,
    experience: application.experience,
    status: application.status,
    processedBy: application.processedBy,
    processedAt: application.processedAt?.toISOString() ?? null,
    createdAt: application.createdAt.toISOString(),
  }
}

/**
 * Заявки на учёбу и работу.
 *
 * Публичный метод создаёт заявку без авторизации: это точка входа с лендинга,
 * ограниченная лимитом на уровне контроллера. Просмотр и смена статуса доступны
 * менеджеру и администратору, каждое изменение статуса пишется в аудит.
 */
@Injectable()
export class ApplicationsService {
  private readonly logger = new Logger(ApplicationsService.name)

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async create(input: ApplicationCreateInput): Promise<{ id: string; status: ApplicationStatus }> {
    const application = await this.prisma.client.application.create({
      data: {
        type: input.type,
        name: input.name,
        phone: input.phone,
        email: input.email?.trim() ? input.email.trim().toLowerCase() : null,
        role: input.role,
        resumeUrl: input.resumeUrl?.trim() || null,
        experience: input.experience?.trim() || null,
        consentAt: new Date(),
      },
      select: { id: true, status: true },
    })

    // Лог создания: по нему видно, что заявка дошла до записи в БД, а не потерялась в прокси.
    this.logger.log(`Заявка ${application.id} сохранена: ${input.type}, роль ${input.role}`)

    await writeAudit({
      action: 'application.created',
      entity: 'Application',
      entityId: application.id,
      metadata: { type: input.type, role: input.role },
    })

    return application
  }

  async list(query: ApplicationsQuery) {
    const where: Prisma.ApplicationWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { type: query.type } : {}),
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
      this.prisma.client.application.count({ where }),
      this.prisma.client.application.findMany({
        where,
        include: applicationInclude,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ])

    return {
      items: items.map(toCard),
      total,
      page: query.page,
      limit: query.limit,
      pages: Math.max(1, Math.ceil(total / query.limit)),
    }
  }

  async update(id: string, input: ApplicationUpdateInput, actorId: string): Promise<ApplicationCard> {
    const current = await this.prisma.client.application.findUnique({ where: { id } })
    if (!current) throw notFound('Заявка не найдена')

    const processed = input.status !== 'NEW'
    validTransition(current.status, input.status)

    const updated = await this.prisma.client.application.update({
      where: { id },
      data: {
        status: input.status,
        processedById: processed ? actorId : null,
        processedAt: processed ? new Date() : null,
      },
      include: applicationInclude,
    })

    await writeAudit({
      actorId,
      action: 'application.updated',
      entity: 'Application',
      entityId: id,
      metadata: { before: current.status, after: updated.status },
    })

    return toCard(updated)
  }
}

/** Отклонённую заявку нельзя вернуть в работу: так история решений не переписывается. */
function validTransition(from: ApplicationStatus, to: ApplicationStatus): void {
  if (from === 'REJECTED' && (to === 'NEW' || to === 'REVIEWING')) {
    throw badRequest('Отклонённую заявку нельзя вернуть в работу')
  }
}
