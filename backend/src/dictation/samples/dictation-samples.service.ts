import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import {
  DICTATION_SAMPLES_PAGE,
  DICTATION_SAMPLE_DEFAULT_DAYS,
  APP_TIMEZONE,
  clipFragment,
  expandModelEntry,
  sampleCardOf,
  sampleShopIds,
  type DictationModelEntry,
  type DictationSampleCard,
  type DictationSampleDetail,
  type DictationSampleExport,
  type DictationSampleList,
  type DictationSampleListItem,
  type DictationSampleRequest,
  type DictationSampleSource,
  type DictationSampleStored,
  type DictationSampleUpdate,
} from '@planner/shared'
import { DataSource, type EntityManager } from 'typeorm'
import { type AuthContext } from '../../auth/auth-context'
import { AccessScopeService, type Scope } from '../../common/access-scope.service'
import { exportSamples } from './dictation-sample-export'

type Db = Pick<EntityManager, 'query'>

interface SampleRow {
  id: string
  created_at: Date
  reference_at: Date
  text: string
  model: string
  outcome: DictationSampleCard[]
  source: DictationSampleSource
  note: string | null
  answer: boolean
  keep: boolean
  eval_case: boolean
}

const COLUMNS = `id, created_at, reference_at, text, model, outcome, source, note, answer, keep, eval_case`
const NOT_FOUND = 'Dieses Diktat gibt es nicht.'

/**
 * Aufbewahrte Diktate (`docs/entwurf-mehrteilige-aufgaben.md`, 9 und 14).
 *
 * - **Nur die eigenen:** Jede Abfrage filtert nach Mandant **und** Person;
 *   Fremdes ist 404, auch für Verwalter.
 * - **Der Schalter gilt hier**, nicht nur auf dem Gerät: Ist er aus, wird nur
 *   gespeichert, was ausdrücklich gemeldet wurde (`flagged`).
 * - **Nie Inhalt ins Protokoll**, auch nicht über eine Ausnahme: Fehler der
 *   Datenbank tragen ihre Parameter mit sich und werden deshalb hier gefangen.
 */
@Injectable()
export class DictationSamplesService {
  private readonly logger = new Logger('Diktat')

  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
  ) {}

  /**
   * Eine Probe speichern, höchstens eine je Lauf. Der Lauf muss ein eigener
   * und gelungen sein. `stored: false` ist endgültig (das Gerät schickt nicht
   * nochmals); 503 heisst: später nochmals versuchen.
   */
  async store(ctx: AuthContext, request: DictationSampleRequest): Promise<DictationSampleStored> {
    const scope = await this.scopes.forUser(ctx)
    scope.assertCanWrite(scope.workspaceId)

    const entries = request.cards.map((card) => expandModelEntry(card.modelEntry))
    if (entries.some((entry) => entry === null)) {
      throw new BadRequestException('Die Antwort der KI passt nicht in die Form.')
    }
    try {
      return await this.dataSource.transaction((manager) =>
        this.insert(manager, scope, request, entries as DictationModelEntry[]),
      )
    } catch (error) {
      if (error instanceof HttpException) throw error
      const code = String((error as { code?: unknown } | null)?.code ?? '-')
      this.logger.warn(
        `Diktat nicht aufbewahrt: Fehlerklasse=${error instanceof Error ? error.constructor.name : typeof error} code=${code}`,
      )
      // Klasse 22: Daten, die Postgres nie annimmt (etwa ein Nullzeichen).
      if (code.startsWith('22')) throw new BadRequestException('Nicht speicherbar.')
      throw new ServiceUnavailableException('Gerade nicht möglich.')
    }
  }

  private async insert(
    db: Db,
    scope: Scope,
    request: DictationSampleRequest,
    entries: DictationModelEntry[],
  ): Promise<DictationSampleStored> {
    if (!request.flagged) {
      const settings = await db.query<Array<{ enabled: boolean }>>(
        `SELECT dictation_samples_enabled AS enabled FROM user_settings WHERE user_id = $1`,
        [scope.userId],
      )
      // Ohne Zeile gilt die Vorgabe: ein.
      if (settings[0]?.enabled === false) return { stored: false }
    }

    // Den Lauf belegen: genau eine Anfrage bekommt ihn, eine Wiederholung nie.
    const claimed = await db.query<
      Array<{ model: string; prompt_hash: string | null; schema_hash: string | null }>
    >(
      `WITH claimed AS (
         UPDATE dictation_runs SET sampled_at = now()
          WHERE parse_id = $1 AND workspace_id = $2 AND user_id = $3
            AND outcome = 'OK' AND sampled_at IS NULL
          RETURNING model, prompt_hash, schema_hash
       ) SELECT * FROM claimed`,
      [request.parseId, scope.workspaceId, scope.userId],
    )
    const run = claimed[0]
    if (!run) {
      const known = await db.query<unknown[]>(
        `SELECT 1 FROM dictation_runs
          WHERE parse_id = $1 AND workspace_id = $2 AND user_id = $3 AND sampled_at IS NOT NULL`,
        [request.parseId, scope.workspaceId, scope.userId],
      )
      return { stored: known.length > 0 }
    }

    const names = await this.shopNames(db, scope.workspaceId, request)
    const outcome = request.cards.map((card) => sampleCardOf(card, names))
    await db.query(
      `INSERT INTO dictation_samples
         (workspace_id, user_id, dictation_id, parse_id, text, reference_at, time_zone,
          model, prompt_hash, schema_hash, model_output, outcome, source, note, answer)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13, $14, $15)`,
      [
        scope.workspaceId,
        scope.userId,
        request.dictationId,
        request.parseId,
        request.text,
        new Date(request.dictatedAt),
        APP_TIMEZONE,
        run.model,
        run.prompt_hash,
        run.schema_hash,
        JSON.stringify(entries),
        JSON.stringify(outcome),
        request.flagged ? 'manual' : 'setting',
        request.note || null,
        request.answer,
      ],
    )
    return { stored: true }
  }

  /** Namen der genannten Orte, auch gelöschter, nur aus dem eigenen Mandanten. */
  private async shopNames(
    db: Db,
    workspaceId: string,
    request: DictationSampleRequest,
  ): Promise<Map<string, string>> {
    const ids = new Set(
      request.cards.flatMap((card) => [
        ...sampleShopIds(card.proposed),
        ...(card.adopted ? sampleShopIds(card.adopted) : []),
        ...card.separate.flatMap(sampleShopIds),
      ]),
    )
    if (ids.size === 0) return new Map()
    const rows = await db.query<Array<{ id: string; name: string }>>(
      `SELECT id, name FROM shops WHERE workspace_id = $1 AND id::text = ANY($2::text[])`,
      [workspaceId, [...ids]],
    )
    return new Map(rows.map((row) => [row.id, row.name]))
  }

  // ── Ansicht ────────────────────────────────────────────────────────────────

  async list(ctx: AuthContext, offset: number): Promise<DictationSampleList> {
    const { workspaceId, userId } = await this.scopes.forUser(ctx)
    const [counts] = await this.dataSource.query<Array<{ total: number; eval_cases: number }>>(
      `SELECT count(*)::int AS total, (count(*) FILTER (WHERE eval_case))::int AS eval_cases
         FROM dictation_samples WHERE workspace_id = $1 AND user_id = $2`,
      [workspaceId, userId],
    )
    const rows = await this.dataSource.query<SampleRow[]>(
      `SELECT ${COLUMNS} FROM dictation_samples
        WHERE workspace_id = $1 AND user_id = $2
        ORDER BY created_at DESC, id DESC
        LIMIT $3 OFFSET $4`,
      [workspaceId, userId, DICTATION_SAMPLES_PAGE, offset],
    )
    return {
      total: counts?.total ?? 0,
      evalCases: counts?.eval_cases ?? 0,
      items: rows.map(toListItem),
    }
  }

  async detail(ctx: AuthContext, id: string): Promise<DictationSampleDetail> {
    const { workspaceId, userId } = await this.scopes.forUser(ctx)
    const rows = await this.dataSource.query<SampleRow[]>(
      `SELECT ${COLUMNS} FROM dictation_samples
        WHERE id = $1 AND workspace_id = $2 AND user_id = $3`,
      [id, workspaceId, userId],
    )
    const row = rows[0]
    if (!row) throw new NotFoundException(NOT_FOUND)
    // Proben von vor den Unteraufgaben kennen `separate` nicht.
    const cards = row.outcome.map((card) => ({ ...card, separate: card.separate ?? [] }))
    return { ...toListItem(row), text: row.text, model: row.model, cards }
  }

  async update(
    ctx: AuthContext,
    id: string,
    patch: DictationSampleUpdate,
  ): Promise<DictationSampleDetail> {
    const current = await this.detail(ctx, id)
    if (patch.evalCase && current.answer) {
      throw new BadRequestException('Eine Antwort zu einem Eintrag taugt nicht als Messfall.')
    }
    const { workspaceId, userId } = await this.scopes.forUser(ctx)
    await this.dataSource.query(
      `UPDATE dictation_samples
          SET keep = coalesce($4, keep), eval_case = coalesce($5, eval_case)
        WHERE id = $1 AND workspace_id = $2 AND user_id = $3`,
      [id, workspaceId, userId, patch.keep ?? null, patch.evalCase ?? null],
    )
    return this.detail(ctx, id)
  }

  /** Endgültig, ohne Papierkorb. */
  async remove(ctx: AuthContext, id: string): Promise<void> {
    if ((await this.deleteWhere(ctx, id)) === 0) throw new NotFoundException(NOT_FOUND)
  }

  /** Alle eigenen, auch die mit «Behalten» und Messfälle. */
  async removeAll(ctx: AuthContext): Promise<number> {
    return this.deleteWhere(ctx, null)
  }

  private async deleteWhere(ctx: AuthContext, id: string | null): Promise<number> {
    const { workspaceId, userId } = await this.scopes.forUser(ctx)
    const rows = await this.dataSource.query<Array<{ n: number }>>(
      `WITH gone AS (
         DELETE FROM dictation_samples
          WHERE workspace_id = $1 AND user_id = $2 AND ($3::uuid IS NULL OR id = $3::uuid)
          RETURNING 1
       ) SELECT count(*)::int AS n FROM gone`,
      [workspaceId, userId, id],
    )
    return rows[0]?.n ?? 0
  }

  /** Die eigenen, als Messfall markierten Proben im Format der Messreihe. */
  async export(ctx: AuthContext): Promise<DictationSampleExport> {
    const { workspaceId, userId } = await this.scopes.forUser(ctx)
    return exportSamples(this.dataSource, { workspaceId, userId })
  }

  // ── Aufräumen ──────────────────────────────────────────────────────────────

  /**
   * Abgelaufenes löschen, nach der heutigen Frist der Person (eine kürzere
   * gilt also auch für ältere Proben). «Behalten» und Messfälle sind
   * ausgenommen, je für sich. Stündlich über `dictation.cleanup`.
   */
  async purgeExpired(): Promise<number> {
    const rows = await this.dataSource.query<Array<{ n: number }>>(
      `WITH gone AS (
         DELETE FROM dictation_samples s
          WHERE NOT s.keep AND NOT s.eval_case
            AND s.created_at < now() - make_interval(days => coalesce(
              (SELECT u.dictation_sample_days FROM user_settings u WHERE u.user_id = s.user_id), $1))
          RETURNING 1
       ) SELECT count(*)::int AS n FROM gone`,
      [DICTATION_SAMPLE_DEFAULT_DAYS],
    )
    return rows[0]?.n ?? 0
  }
}

function toListItem(row: SampleRow): DictationSampleListItem {
  const count = (result: DictationSampleCard['result']) =>
    row.outcome.filter((card) => card.result === result).length
  return {
    id: row.id,
    createdAt: row.created_at.toISOString(),
    dictatedAt: row.reference_at.toISOString(),
    excerpt: clipFragment(row.text.replace(/\s+/g, ' ')),
    source: row.source,
    note: row.note,
    answer: row.answer,
    keep: row.keep,
    evalCase: row.eval_case,
    kept: count('KEPT'),
    edited: count('EDITED'),
    discarded: count('DISCARDED'),
  }
}
