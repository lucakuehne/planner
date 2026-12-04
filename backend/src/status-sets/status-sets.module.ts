import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { StatusSet } from './status-set.entity'
import { Status } from './status.entity'
import { StatusSetsController } from './status-sets.controller'
import { StatusSetsService } from './status-sets.service'

@Module({
  imports: [TypeOrmModule.forFeature([StatusSet, Status])],
  controllers: [StatusSetsController],
  providers: [StatusSetsService],
  exports: [StatusSetsService],
})
export class StatusSetsModule {}
