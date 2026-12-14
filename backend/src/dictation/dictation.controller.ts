import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import {
  dictationCommitRequestSchema,
  dictationCommitResponseSchema,
  dictationDuplicatesRequestSchema,
  dictationDuplicatesResponseSchema,
  dictationParseRequestSchema,
  dictationParseResponseSchema,
  dictationStatusSchema,
  dictationTargetsRequestSchema,
  dictationTargetsResponseSchema,
  dictationUndoRequestSchema,
  dictationUndoResponseSchema,
  type DictationCommitResponse,
  type DictationDuplicatesResponse,
  type DictationParseResponse,
  type DictationStatusDto,
  type DictationTargetsResponse,
  type DictationUndoResponse,
} from '@planner/shared'
import { Auth, type AuthContext } from '../auth/auth-context'
import { ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto } from '../common/zod-dto'
import { DictationChangeService } from './dictation-change.service'
import { DictationCommitService } from './dictation-commit.service'
import { DictationDuplicatesService } from './dictation-duplicates.service'
import { DictationParseService } from './dictation-parse.service'
import { DictationRunsService } from './dictation-runs.service'
import { DictationTargetsService } from './dictation-targets.service'

class DictationParseDto extends createZodDto(dictationParseRequestSchema) {}
class DictationDuplicatesDto extends createZodDto(dictationDuplicatesRequestSchema) {}
class DictationCommitDto extends createZodDto(dictationCommitRequestSchema) {}
class DictationTargetsDto extends createZodDto(dictationTargetsRequestSchema) {}
class DictationUndoDto extends createZodDto(dictationUndoRequestSchema) {}

/**
 * Diktat-Erfassung, Stufe 1 (`docs/spec-diktat.md`, 4.3).
 *
 * Fehler kommen als `{ statusCode, message, code }` mit einem
 * `DICTATION_*`-Code (`dictation-http-errors.ts`). Schreibrechte prüfen die
 * Dienste (VIEWER → 403).
 */
@ApiTags('Diktat')
@Controller('capture/dictation')
export class DictationController {
  constructor(
    private readonly runs: DictationRunsService,
    private readonly parser: DictationParseService,
    private readonly duplicates: DictationDuplicatesService,
    private readonly committer: DictationCommitService,
    private readonly targets: DictationTargetsService,
    private readonly changes: DictationChangeService,
  ) {}

  /** Jede Rolle, auch ohne Schlüssel (`enabled: false`). */
  @Get('status')
  @ApiOperation({ summary: 'Diktat: eingerichtet? Modell und Tageslimit' })
  @ApiZodResponse(dictationStatusSchema)
  async status(@Auth() ctx: AuthContext): Promise<DictationStatusDto> {
    return this.runs.status(ctx)
  }

  /**
   * Ein Diktat aufteilen. Dieselbe `parseId` holt dasselbe Ergebnis ab (auch
   * dann 200), ohne neuen Aufruf und ohne neue Zählung.
   *
   * 503 `DICTATION_DISABLED`, 402 `DICTATION_BUDGET_EXHAUSTED`, 503
   * `DICTATION_UNAVAILABLE`, 504 `DICTATION_TIMEOUT`, 500
   * `DICTATION_MISCONFIGURED`, 429 `DICTATION_DAILY_LIMIT`, 409
   * `DICTATION_BUSY`, 410 `DICTATION_RESULT_EXPIRED`, 422
   * `DICTATION_UNPARSABLE` bzw. `DICTATION_TOO_LONG`.
   */
  @Post('parse')
  @HttpCode(200)
  @ApiOperation({ summary: 'Diktat in Einträge aufteilen (Claude)' })
  @ApiZodBody(DictationParseDto)
  @ApiZodResponse(dictationParseResponseSchema)
  async parse(
    @Auth() ctx: AuthContext,
    @Body() body: DictationParseDto,
  ): Promise<DictationParseResponse> {
    return this.parser.parse(ctx, body)
  }

  /** Ohne Claude und ohne Tageslimit; geht auch ohne Schlüssel. */
  @Post('duplicates')
  @HttpCode(200)
  @ApiOperation({ summary: 'Karten auf gleiche bestehende Einträge prüfen' })
  @ApiZodBody(DictationDuplicatesDto)
  @ApiZodResponse(dictationDuplicatesResponseSchema)
  async checkDuplicates(
    @Auth() ctx: AuthContext,
    @Body() body: DictationDuplicatesDto,
  ): Promise<DictationDuplicatesResponse> {
    return this.duplicates.check(ctx, body)
  }

  /**
   * Angehakte Karten übernehmen, Eintrag für Eintrag. 200 mit einem Ergebnis
   * pro Eintrag, auch wenn einzelne scheitern; 400 nur bei kaputtem Rumpf.
   * Dieselbe `entryId` legt nie zweimal an. Geht auch ohne Schlüssel.
   */
  @Post('commit')
  @HttpCode(200)
  @ApiOperation({ summary: 'Geprüfte Karten als Einträge anlegen' })
  @ApiZodBody(DictationCommitDto)
  @ApiZodResponse(dictationCommitResponseSchema)
  async commit(
    @Auth() ctx: AuthContext,
    @Body() body: DictationCommitDto,
  ): Promise<DictationCommitResponse> {
    return this.committer.commit(ctx, body)
  }

  /**
   * Änderungskarten neu prüfen (`docs/spec-diktat-aendern.md`, 9.2): frische
   * Kandidaten samt «vorher»; ein gewählter Eintrag bleibt gewählt. Ohne
   * Claude und ohne Tageslimit; geht auch ohne Schlüssel.
   */
  @Post('targets')
  @HttpCode(200)
  @ApiOperation({ summary: 'Änderungskarten: gemeinte Einträge neu suchen' })
  @ApiZodBody(DictationTargetsDto)
  @ApiZodResponse(dictationTargetsResponseSchema)
  async checkTargets(
    @Auth() ctx: AuthContext,
    @Body() body: DictationTargetsDto,
  ): Promise<DictationTargetsResponse> {
    return this.targets.recheck(ctx, body)
  }

  /**
   * Übernommene Änderungen zurücknehmen (`docs/spec-diktat-aendern.md`, 12):
   * je Karte UNDONE, ALREADY, CONFLICT, GONE, EXPIRED oder FAILED. Nur
   * Änderungen, 24 Stunden lang; Angelegtes bleibt. Geht auch ohne Schlüssel.
   */
  @Post('undo')
  @HttpCode(200)
  @ApiOperation({ summary: 'Übernommene Änderungen zurücknehmen' })
  @ApiZodBody(DictationUndoDto)
  @ApiZodResponse(dictationUndoResponseSchema)
  async undo(
    @Auth() ctx: AuthContext,
    @Body() body: DictationUndoDto,
  ): Promise<DictationUndoResponse> {
    return this.changes.undo(ctx, body.entryIds)
  }
}
