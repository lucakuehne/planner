import { Module } from '@nestjs/common'
import { ProcurementCoreModule } from '../procurement/procurement-core.module'
import { TasksModule } from '../tasks/tasks.module'
import { TrashController } from './trash.controller'
import { TrashService } from './trash.service'

@Module({
  // Für den Abgleich «besorgt» beim Zurückholen eines Artikels und den
  // Selbstabschluss beim Zurückholen eines Schritts.
  imports: [ProcurementCoreModule, TasksModule],
  controllers: [TrashController],
  providers: [TrashService],
  // Für «Rückgängig» des Diktats (Wiederherstellen in dessen Transaktion).
  exports: [TrashService],
})
export class TrashModule {}
