import { Module } from '@nestjs/common'
import { ProcurementCoreModule } from '../procurement/procurement-core.module'
import { TrashController } from './trash.controller'
import { TrashService } from './trash.service'

@Module({
  // Für den Abgleich «besorgt» beim Zurückholen eines Artikels.
  imports: [ProcurementCoreModule],
  controllers: [TrashController],
  providers: [TrashService],
  // Für «Rückgängig» des Diktats (Wiederherstellen in dessen Transaktion).
  exports: [TrashService],
})
export class TrashModule {}
