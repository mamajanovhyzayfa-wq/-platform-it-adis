import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common'
import { Throttle } from '@nestjs/throttler'
import { CurrentUser, Public, Roles, type AuthUser } from '../../common/decorators.js'
import { zodBody } from '../../common/zod.pipe.js'
import { badRequest } from '../../../lib/errors.js'
import {
  PaymentsService,
  paymentCreateSchema,
  paymentUpdateSchema,
  paymentsQuerySchema,
  type PaymentCreateInput,
  type PaymentUpdateInput,
  type PaymentsQuery,
} from './payments.service.js'

function parseQuery(raw: Record<string, unknown>): PaymentsQuery {
  const result = paymentsQuerySchema.safeParse(raw)
  if (!result.success) {
    throw badRequest(
      'Некорректные параметры фильтра',
      result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    )
  }
  return result.data
}

/**
 * Заявки на оплату тарифов.
 *
 * POST открыт для лендинга и ограничен 5 заявками за 10 минут с одного IP.
 * Просмотр и подтверждение оплаты — только администратор.
 */
@Controller('api/payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 10 * 60 * 1000 } })
  @Post()
  create(@Body(zodBody(paymentCreateSchema)) body: PaymentCreateInput) {
    return this.payments.create(body)
  }

  @Roles('ADMIN')
  @Get()
  list(@Query() query: Record<string, unknown>) {
    return this.payments.list(parseQuery(query))
  }

  @Roles('ADMIN')
  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(zodBody(paymentUpdateSchema)) body: PaymentUpdateInput) {
    return this.payments.updateStatus(id, body, user.userId)
  }
}
