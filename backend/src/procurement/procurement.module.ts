import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { EventsModule } from '../events/events.module'
import { TasksModule } from '../tasks/tasks.module'
import { ErrandTaskService } from './errand-task.service'
import { ItemsController } from './items.controller'
import { ItemsService } from './items.service'
import { ProcurementCoreModule } from './procurement-core.module'
import { ProcurementItem, ProcurementItemShop } from './procurement-item.entity'
import { Shipment, ShipmentItem } from './shipment.entity'
import { ShipmentsController } from './shipments.controller'
import { ShipmentsService } from './shipments.service'
import { ShopPlanService } from './shop-plan.service'
import { Shop } from './shop.entity'
import { ShopsController } from './shops.controller'
import { ShopsService } from './shops.service'

/**
 * Besorgen & Sendungen: Läden, Einkaufsliste, Pakete.
 *
 * Importiert Aufgaben und Termine (Gänge und Lieferfenster entstehen über
 * deren Dienste, mit allen Prüfungen) — umgekehrt sehen jene nur den
 * `ProcurementCoreModule`, sonst entstünde ein Ringbezug.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Shop, ProcurementItem, ProcurementItemShop, Shipment, ShipmentItem]),
    TasksModule,
    EventsModule,
    ProcurementCoreModule,
  ],
  controllers: [ShopsController, ItemsController, ShipmentsController],
  providers: [ShopsService, ItemsService, ShopPlanService, ShipmentsService, ErrandTaskService],
  // Für die Diktat-Erfassung: sie legt Läden, Artikel und Sendungen über deren Dienste an.
  exports: [ShopsService, ItemsService, ShipmentsService],
})
export class ProcurementModule {}
