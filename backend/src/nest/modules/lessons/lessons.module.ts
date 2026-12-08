import { Module } from '@nestjs/common'
import { LessonsController } from './lessons.controller.js'
import { LessonsService } from './lessons.service.js'
import { LiveDigitalService } from './livedigital.service.js'

@Module({
  controllers: [LessonsController],
  providers: [LessonsService, LiveDigitalService],
  exports: [LessonsService, LiveDigitalService],
})
export class LessonsModule {}
