import { Module } from '@nestjs/common'
import { CONFIG, type AppConfig } from '../config/env'
import { PLACE_SEARCH_CLIENT, createPlaceSearchClient } from './place-search-client'
import { PlaceSearchController } from './place-search.controller'
import { PlaceSearchService } from './place-search.service'

/**
 * Ortssuche (`docs/spec-ortssuche.md`). Der Client entsteht in einer Factory
 * aus der geprüften Konfiguration (kein eifriges `forRoot`); er hält den
 * Zwischenspeicher und die Grenzen für die ganze Installation.
 */
@Module({
  controllers: [PlaceSearchController],
  providers: [
    {
      provide: PLACE_SEARCH_CLIENT,
      inject: [CONFIG],
      useFactory: (config: AppConfig) => createPlaceSearchClient(config),
    },
    PlaceSearchService,
  ],
})
export class PlaceSearchModule {}
