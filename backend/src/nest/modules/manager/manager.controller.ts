import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common'
import { CurrentUser, Roles, type AuthUser } from '../../common/decorators.js'
import { zodBody } from '../../common/zod.pipe.js'
import { badRequest } from '../../../lib/errors.js'
import {
  ManagerService,
  managerEnrollSchema,
  managerLeadCreateSchema,
  managerShopOrdersQuerySchema,
  managerStudentsQuerySchema,
  managerTicketUpdateSchema,
  managerTicketsQuerySchema,
  type ManagerEnrollInput,
  type ManagerLeadCreateInput,
  type ManagerShopOrdersQuery,
  type ManagerStudentsQuery,
  type ManagerTicketUpdateInput,
  type ManagerTicketsQuery,
} from './manager.service.js'

/** Единый формат ошибки для мусорных query-параметров: 422 с полями. */
function queryError(issues: ReadonlyArray<{ path: readonly PropertyKey[]; message: string }>): never {
  throw badRequest(
    'Некорректные параметры фильтра',
    issues.map((issue) => ({ path: issue.path.map(String).join('.'), message: issue.message })),
  )
}

function parseStudentsQuery(raw: Record<string, unknown>): ManagerStudentsQuery {
  const result = managerStudentsQuerySchema.safeParse(raw)
  if (!result.success) queryError(result.error.issues)
  return result.data
}

function parseTicketsQuery(raw: Record<string, unknown>): ManagerTicketsQuery {
  const result = managerTicketsQuerySchema.safeParse(raw)
  if (!result.success) queryError(result.error.issues)
  return result.data
}

function parseShopOrdersQuery(raw: Record<string, unknown>): ManagerShopOrdersQuery {
  const result = managerShopOrdersQuerySchema.safeParse(raw)
  if (!result.success) queryError(result.error.issues)
  return result.data
}

/** Кабинет менеджера: сводка, ученики, лиды, заявки, обращения и магазин. */
@Roles('MANAGER', 'ADMIN')
@Controller('api/manager')
export class ManagerController {
  constructor(private readonly manager: ManagerService) {}

  @Get('overview')
  overview() {
    return this.manager.overview()
  }

  @Get('students')
  students(@Query() query: Record<string, unknown>) {
    return this.manager.students(parseStudentsQuery(query))
  }

  @Post('leads')
  createLead(@CurrentUser() user: AuthUser, @Body(zodBody(managerLeadCreateSchema)) body: ManagerLeadCreateInput) {
    return this.manager.createLead(body, user.userId)
  }

  @Get('tickets')
  tickets(@Query() query: Record<string, unknown>) {
    return this.manager.tickets(parseTicketsQuery(query))
  }

  @Patch('tickets/:id')
  updateTicket(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(zodBody(managerTicketUpdateSchema)) body: ManagerTicketUpdateInput,
  ) {
    return this.manager.updateTicket(id, body, user.userId)
  }

  @Get('shop-orders')
  shopOrders(@Query() query: Record<string, unknown>) {
    return this.manager.shopOrders(parseShopOrdersQuery(query))
  }

  @Patch('shop-orders/:id/issue')
  issueShopOrder(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.manager.issueShopOrder(id, user.userId)
  }

  @Get('enrollment-courses')
  enrollmentCourses() {
    return this.manager.enrollmentCourses()
  }

  @Post('applications/:id/enroll')
  enroll(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(zodBody(managerEnrollSchema)) body: ManagerEnrollInput,
  ) {
    return this.manager.enrollApplication(id, body, user.userId)
  }
}
