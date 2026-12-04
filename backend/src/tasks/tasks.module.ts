import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { ProcurementCoreModule } from '../procurement/procurement-core.module'
import { Status } from '../status-sets/status.entity'
import { TasksController } from './tasks.controller'
import { TasksService } from './tasks.service'
import { Task, TaskDependency } from './task.entity'

@Module({
  imports: [TypeOrmModule.forFeature([Task, TaskDependency, Status]), ProcurementCoreModule],
  controllers: [TasksController],
  providers: [TasksService],
  exports: [TasksService],
})
export class TasksModule {}
