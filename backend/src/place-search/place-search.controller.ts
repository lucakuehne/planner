import { Controller, Get, Query } from '@nestjs/common'
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger'
import { placeSearchResponseSchema, type PlaceSearchResponseDto } from '@planner/shared'
import { ApiZodResponse } from '../common/api-zod'
import { PlaceSearchService } from './place-search.service'

/**
 * Ortssuche über OpenStreetMap (`docs/spec-ortssuche.md`). Nur für
 * angemeldete Personen (globaler `AuthGuard`); liest nur, schreibt nichts.
 * Antwortet immer mit 200: Fehler der Dienste kommen als leere Liste mit
 * `notice`.
 */
@ApiTags('Besorgen')
@Controller('places')
export class PlaceSearchController {
  constructor(private readonly places: PlaceSearchService) {}

  @Get('search')
  @ApiOperation({ summary: 'Ort suchen (OpenStreetMap): Treffer mit Name und Adresse' })
  @ApiQuery({ name: 'q', required: true, example: 'Coop Uster' })
  @ApiQuery({
    name: 'explicit',
    required: false,
    example: '1',
    description: '«Genauer suchen» (Nominatim); beim Tippen weglassen.',
  })
  @ApiZodResponse(placeSearchResponseSchema)
  async search(
    @Query('q') q?: string,
    @Query('explicit') explicit?: string,
  ): Promise<PlaceSearchResponseDto> {
    return this.places.search(typeof q === 'string' ? q : undefined, explicit === '1')
  }
}
