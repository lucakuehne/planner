import { Global, Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { TimeBlock } from './time-block.entity'
import { TimeBlocksController } from './time-blocks.controller'
import { TimeBlocksService } from './time-blocks.service'

/** Global: Kalender und Aufgaben brauchen beide die geplanten Zeiten. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([TimeBlock])],
  controllers: [TimeBlocksController],
  providers: [TimeBlocksService],
  exports: [TimeBlocksService],
})
export class TimeBlocksModule {}
