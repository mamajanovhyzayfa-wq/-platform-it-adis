import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common'
import { CurrentUser, Roles, type AuthUser } from '../../common/decorators.js'
import { zodBody } from '../../common/zod.pipe.js'
import {
  LessonsService,
  lessonCreateSchema,
  lessonProgressSchema,
  lessonUpdateSchema,
  type LessonCreateInput,
  type LessonUpdateInput,
} from './lessons.service.js'
import { LiveDigitalService } from './livedigital.service.js'

/** Курсы и уроки: учебный контент, прогресс и управление уроками преподавателем. */
@Controller('api/lessons')
export class LessonsController {
  constructor(
    private readonly lessons: LessonsService,
    private readonly conference: LiveDigitalService,
  ) {}

  /** Создаёт комнату LiveDigital для урока (один раз). */
  @Roles('TEACHER', 'ADMIN')
  @Post(':id/conference')
  createConference(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.conference.createRoom(id, user.userId, user.role)
  }

  /** Запускает конференцию урока (ученики смогут войти). */
  @Roles('TEACHER', 'ADMIN')
  @Post(':id/conference/start')
  startConference(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.conference.setActive(id, user.userId, user.role, true)
  }

  /** Завершает конференцию урока. */
  @Roles('TEACHER', 'ADMIN')
  @Post(':id/conference/stop')
  stopConference(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.conference.setActive(id, user.userId, user.role, false)
  }

  /** Запускает запись конференции урока. */
  @Roles('TEACHER', 'ADMIN')
  @Post(':id/conference/record/start')
  startRecording(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.conference.startRecording(id, user.userId, user.role)
  }

  /** Останавливает запись конференции урока. */
  @Roles('TEACHER', 'ADMIN')
  @Post(':id/conference/record/stop')
  stopRecording(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.conference.stopRecording(id, user.userId, user.role)
  }

  /** Выпускает ссылку на вход в конференцию для текущего пользователя (роль по его правам). */
  @Post(':id/conference/join')
  joinConference(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.conference.getJoinToken(id, user.userId, user.role)
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.lessons.detail(id, user.userId, user.role)
  }

  @Get(':id/playback')
  playback(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.lessons.playback(id, user.userId, user.role)
  }

  @Patch(':id/progress')
  saveProgress(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(zodBody(lessonProgressSchema)) body: { positionSeconds: number },
  ) {
    return this.lessons.saveProgress(id, user.userId, user.role, body.positionSeconds)
  }

  @Post(':id/complete')
  complete(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.lessons.complete(id, user.userId, user.role)
  }

  @Roles('TEACHER', 'ADMIN')
  @Post()
  create(@CurrentUser() user: AuthUser, @Body(zodBody(lessonCreateSchema)) body: LessonCreateInput) {
    return this.lessons.create(body, user.userId, user.role)
  }

  @Roles('TEACHER', 'ADMIN')
  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(zodBody(lessonUpdateSchema)) body: LessonUpdateInput,
  ) {
    return this.lessons.update(id, body, user.userId, user.role)
  }

  @Roles('TEACHER', 'ADMIN')
  @HttpCode(204)
  @Delete(':id')
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<void> {
    await this.lessons.remove(id, user.userId, user.role)
  }
}
