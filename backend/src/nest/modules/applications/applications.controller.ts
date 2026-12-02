import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common'
import { Throttle } from '@nestjs/throttler'
import { CurrentUser, Public, Roles, type AuthUser } from '../../common/decorators.js'
import { zodBody } from '../../common/zod.pipe.js'
import { badRequest } from '../../../lib/errors.js'
import {
  ApplicationsService,
  applicationCreateSchema,
  applicationUpdateSchema,
  applicationsQuerySchema,
  type ApplicationCreateInput,
  type ApplicationUpdateInput,
  type ApplicationsQuery,
} from './applications.service.js'

function parseQuery(raw: Record<string, unknown>): ApplicationsQuery {
  const result = applicationsQuerySchema.safeParse(raw)
  if (!result.success) {
    throw badRequest(
      'Некорректные параметры фильтра',
      result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    )
  }
  return result.data
}

/**
 * Заявки «Хочу учиться» и «Хочу работать».
 *
 * POST открыт для лендинга (5 заявок за 10 минут с IP). Просмотр и смена
 * статуса — только менеджеру и администратору.
 */
@Controller('api/applications')
export class ApplicationsController {
  constructor(private readonly applications: ApplicationsService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 10 * 60 * 1000 } })
  @Post()
  create(@Body(zodBody(applicationCreateSchema)) body: ApplicationCreateInput) {
    return this.applications.create(body)
  }

  @Roles('MANAGER', 'ADMIN')
  @Get()
  list(@Query() query: Record<string, unknown>) {
    return this.applications.list(parseQuery(query))
  }

  @Roles('MANAGER', 'ADMIN')
  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(zodBody(applicationUpdateSchema)) body: ApplicationUpdateInput,
  ) {
    return this.applications.update(id, body, user.userId)
  }
}
