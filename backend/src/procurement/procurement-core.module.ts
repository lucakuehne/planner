import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { ActivityModule } from '../activity/activity.module'
import { CommonModule } from '../common/common.module'
import { ProcurementItem, ProcurementItemShop } from './procurement-item.entity'
import { ProcurementReadService } from './procurement-read.service'
import { Shipment, ShipmentItem } from './shipment.entity'
import { ShipmentEffectsService } from './shipment-effects.service'
import { Shop } from './shop.entity'

/**
 * Der Kern von Besorgen: was Aufgaben, Termine und Kalender von Sendungen
 * wissen müssen.
 *
 * Ein eigenes Modul gegen den Ringbezug: `ProcurementModule` braucht
 * `TasksModule` (Gänge anlegen), und `TasksModule` braucht die Folgen des
 * Abhakens für Sendungen. Der Kern hängt deshalb **nur** an TypeORM, dem
 * Sichtbarkeitsbereich und dem Änderungsfluss — nie an Aufgaben oder
 * Terminen — und arbeitet für deren Folgen mit rohem SQL.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Shop, ProcurementItem, ProcurementItemShop, Shipment, ShipmentItem]),
    CommonModule,
    ActivityModule,
  ],
  providers: [ShipmentEffectsService, ProcurementReadService],
  exports: [ShipmentEffectsService, ProcurementReadService],
})
export class ProcurementCoreModule {}
