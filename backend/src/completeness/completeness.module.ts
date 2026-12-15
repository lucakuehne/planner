import { Module } from '@nestjs/common'
import { CompletenessController } from './completeness.controller'
import { CompletenessService } from './completeness.service'

/** Vervollständigen: Zahl und Warteschlange (Paket V1). */
@Module({
  controllers: [CompletenessController],
  providers: [CompletenessService],
})
export class CompletenessModule {}
