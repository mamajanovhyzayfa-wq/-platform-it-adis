import { Controller, Get } from '@nestjs/common'
import { CurrentUser, Roles, type AuthUser } from '../../common/decorators.js'
import { ParentService } from './parent.service.js'

/**
 * Кабинет родителя: успеваемость, посещаемость, отчёты и IT Coins ребёнка.
 * Список детей определяется связью ParentStudentLink на сервере — подставить
 * чужой идентификатор ученика в запросе нельзя.
 */
@Roles('PARENT')
@Controller('api/parent')
export class ParentController {
  constructor(private readonly parent: ParentService) {}

  @Get('dashboard')
  dashboard(@CurrentUser() user: AuthUser) {
    return this.parent.dashboard(user.userId, user.role)
  }
}
