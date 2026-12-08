import { Body, Controller, Get, Post } from '@nestjs/common'
import { CurrentUser, Roles, type AuthUser } from '../../common/decorators.js'
import { zodBody } from '../../common/zod.pipe.js'
import { SupportService, ticketCreateSchema, type TicketCreateInput } from './support.service.js'

/** Обращения в поддержку: ученик создаёт и читает только свои. */
@Roles('STUDENT')
@Controller('api/support')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Post('tickets')
  create(@CurrentUser() user: AuthUser, @Body(zodBody(ticketCreateSchema)) body: TicketCreateInput) {
    return this.support.create(body, user.userId)
  }

  @Get('tickets')
  my(@CurrentUser() user: AuthUser) {
    return this.support.my(user.userId)
  }
}
