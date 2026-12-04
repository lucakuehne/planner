import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { EventsModule } from '../events/events.module'
import { TasksModule } from '../tasks/tasks.module'
import { TemplateItem } from './template-item.entity'
import { Template } from './template.entity'
import { TemplatesController } from './templates.controller'
import { TemplatesService } from './templates.service'

@Module({
  imports: [TypeOrmModule.forFeature([Template, TemplateItem]), TasksModule, EventsModule],
  controllers: [TemplatesController],
  providers: [TemplatesService],
  exports: [TemplatesService],
})
export class TemplatesModule {}
