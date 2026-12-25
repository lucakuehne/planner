import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common'
import {
  DICTATION_ENTITY_KINDS,
  DICTATION_FLAG_TEXTS,
  createEventSchema,
  createProcurementItemSchema,
  createShipmentSchema,
  createShopSchema,
  createTaskSchema,
  dictationChangeDraftSchema,
  dictationCommittableDraftSchema,
  draftToCreateRequest,
  effectiveDictatedAt,
  isRedChange,
  selectedCandidate,
  validateChangeDraft,
  type DictationCommitResponse,
  type DictationCommitResultDto,
  type DictationCreateRequest,
  type DictationEntityKind,
  type DictationShopInput,
  type TaskTemplatePayload,
  type dictationCommitRequestSchema,
} from '@planner/shared'
import { DataSource, type EntityManager } from 'typeorm'
import { type z } from 'zod'
import { ChangeFeedService, type WriteContext } from '../activity/change-feed.service'
import { type AuthContext } from '../auth/auth-context'
import { AccessScopeService, type Scope } from '../common/access-scope.service'
import { EventsService } from '../events/events.service'
import { ItemsService } from '../procurement/items.service'
import { ShipmentsService } from '../procurement/shipments.service'
import { ShopsService } from '../procurement/shops.service'
import { lockTaskGraph } from '../tasks/task-lock'
import { TasksService } from '../tasks/tasks.service'
import {
  findTaskTemplate,
  livingPlaceIds,
  templateRootPayload,
  type StepPlan,
} from '../tasks/template-steps'
import {
  CHANGE_MESSAGES,
  DictationChangeFailure,
  DictationChangeService,
  type PreparedChange,
} from './dictation-change.service'
import { DICTATION_CLOCK, type DictationClock } from './dictation-clock'

/**
 * Der Rumpf von `POST /capture/dictation/commit`, wie ihn die Pipe liefert:
 * Entwürfe nur grob geprüft (`{ kind }` plus beliebige Felder). Die volle
 * Prüfung macht `commit` pro Eintrag (B-4).
 */
export type DictationCommitRequestBody = z.infer<typeof dictationCommitRequestSchema>
type CommitEntry = DictationCommitRequestBody['entries'][number]

type Db = Pick<EntityManager, 'query'>

/** Was ein gescheiterter Eintrag dem Gerät meldet (`error` im Ergebnis). */
export interface DictationCommitError {
  code: string
  message: string
  path: string | null
}

/**
 * Ein fachliches Scheitern, das der Dienst selbst feststellt (gelöschter
 * Laden, fremde Karte, nicht übernehmbare Art). Als Ausnahme geworfen, damit
 * die Transaktion des Eintrags samt neuem Laden zurückrollt.
 */
export class DictationCommitFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly path: string | null = null,
  ) {
    super(message)
    this.name = 'DictationCommitFailure'
  }
}

const SAVE_FAILED = 'Speichern fehlgeschlagen.'
const ENTRY_TAKEN_MESSAGE = 'Diese Karte lässt sich nicht speichern.'
const TEMPLATE_GONE_MESSAGE = 'Diese Vorlage gibt es nicht mehr. Bitte nochmals «Übernehmen».'
/** Alte Hinweiskarte (Entscheid 23, abgelöst): ändert nichts. */
const CHANGE_NOTICE_MESSAGE =
  'Diese alte Hinweiskarte ändert nichts. Bitte das Diktat neu aufteilen oder im Planer ändern.'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Fehler eines Eintrags → `error` im Ergebnis (`docs/spec-diktat.md`, 4.8).
 *
 * Nur Klassen und Codes zählen, nie Meldungstexte. Was nicht erkannt wird,
 * heisst «Speichern fehlgeschlagen.»: die Meldung einer unerwarteten
 * Ausnahme (etwa eines Datenbankfehlers) geht nie an das Gerät.
 */
export function commitErrorOf(error: unknown): DictationCommitError {
  if (error instanceof DictationCommitFailure || error instanceof DictationChangeFailure) {
    return { code: error.code, message: error.message, path: error.path }
  }
  if (error instanceof BadRequestException) {
    const body = error.getResponse()
    const first = firstIssueOf(body)
    return {
      code: 'INVALID',
      message: first?.message || messageOf(body) || error.message,
      path: first?.path || null,
    }
  }
  if (error instanceof NotFoundException) {
    return {
      code: 'NOT_FOUND',
      message: messageOf(error.getResponse()) || error.message,
      path: null,
    }
  }
  if (error instanceof ConflictException) {
    const body = error.getResponse()
    const code = codeOf(body)
    // Änderungen: eine eigene, handlungsleitende Meldung (`docs/spec-diktat-aendern.md`, 14).
    if (code === 'OPEN_SUBTASKS') {
      return { code, message: CHANGE_MESSAGES.OPEN_SUBTASKS, path: 'op' }
    }
    // «Trotzdem» gibt es nur in der Aufgabe, wo die Wartezeit auch steht.
    if (code === 'WAITING_UNTIL') {
      return { code, message: `${messageOf(body)} Bitte in der Aufgabe abschliessen.`, path: 'op' }
    }
    if (code) return { code, message: messageOf(body) || error.message, path: null }
  }
  return { code: 'ERROR', message: SAVE_FAILED, path: null }
}

/**
 * Ein Laden gleichen Namens entstand zwischen Nachsehen und Anlegen (anderer
 * gleichzeitiger `commit`): Eindeutigkeitsindex `ux_shops_name` oder die
 * Vorabprüfung von `ShopsService.createWithin`. Dann wird der Eintrag einmal
 * wiederholt; die zweite Runde findet den Laden.
 */
export function isShopNameConflict(error: unknown): boolean {
  if (error instanceof ConflictException) return codeOf(error.getResponse()) === 'SHOP_NAME_TAKEN'
  if (typeof error !== 'object' || error === null) return false
  const { code, constraint } = error as { code?: unknown; constraint?: unknown }
  return code === '23505' && constraint === 'ux_shops_name'
}

/**
 * Ein Deadlock (`40P01`) oder ein Serialisierungsfehler (`40001`) in der
 * Transaktion eines Eintrags: etwa zwei gleichzeitige Commits, die dieselben
 * zwei neuen Läden in umgekehrter Reihenfolge anlegen. Postgres bricht einen
 * davon ab; die Wiederholung findet beide Läden.
 */
export function isTransactionConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const own = (error as { code?: unknown }).code
  const driver = (error as { driverError?: { code?: unknown } | null }).driverError?.code
  return [own, driver].some((code) => code === '40P01' || code === '40001')
}

/**
 * Felder der Create-Requests → Felder der Karte, damit ein Pfad aus der
 * vollen Prüfung auf dasselbe Feld zeigt wie eine Marke (`DictationFlagField`).
 */
const DRAFT_FIELD_OF: Record<DictationEntityKind, Readonly<Record<string, string>>> = {
  TASK: {
    placeIds: 'places',
    descriptionMd: 'description',
    earliestStartAt: 'fromDate',
    latestEndAt: 'dueDate',
    estimatedDurationMinutes: 'estimatedMinutes',
    tagIds: 'tags',
  },
  EVENT: {
    placeId: 'location',
    descriptionMd: 'description',
    isAllDay: 'allDay',
    startDate: 'date',
    startsAt: 'startTime',
    endsAt: 'endTime',
    tagIds: 'tags',
  },
  ITEM: { name: 'title', note: 'note' },
  SHIPMENT: {
    direction: 'shipmentType',
    outKind: 'shipmentType',
    readyAt: 'shipmentType',
    shopId: 'merchant',
    pickupShopId: 'pickupPlace',
  },
}

/** Erstes Pfadglied umbenennen, den Rest behalten («tagIds.0» → «tags.0»). */
export function draftFieldOf(kind: DictationEntityKind, path: string | null): string | null {
  if (!path) return null
  const [head = '', ...rest] = path.split('.')
  return [DRAFT_FIELD_OF[kind][head] ?? head, ...rest].join('.')
}

/**
 * `POST /capture/dictation/commit` (`docs/spec-diktat.md`, 4.8): Eintrag für
 * Eintrag, jeder in eigener Transaktion, idempotent über `dictation_entries`.
 *
 * Duplikate blockieren nicht: was angehakt kommt, ist bestätigt. Angelegt
 * wird nur über die `createWithin`-Methoden der Fachdienste — dieselben
 * Prüfungen, dasselbe Aktivitätsprotokoll wie beim Anlegen von Hand.
 */
@Injectable()
export class DictationCommitService {
  private readonly logger = new Logger('Diktat')

  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly changeFeed: ChangeFeedService,
    private readonly tasks: TasksService,
    private readonly events: EventsService,
    private readonly shops: ShopsService,
    private readonly items: ItemsService,
    private readonly shipments: ShipmentsService,
    private readonly changes: DictationChangeService,
    @Inject(DICTATION_CLOCK) private readonly clock: DictationClock,
  ) {}

  async commit(
    ctx: AuthContext,
    request: DictationCommitRequestBody,
  ): Promise<DictationCommitResponse> {
    const scope = await this.scopes.forUser(ctx)
    // VIEWER → 403 für die ganze Anfrage, bevor irgendetwas versucht wird.
    scope.assertCanWrite(scope.workspaceId)

    const results: DictationCommitResultDto[] = []
    // Der Reihe nach: zwei Karten mit demselben neuen Laden ergeben so einen.
    for (const entry of request.entries) {
      results.push(await this.commitEntry(ctx, scope, request.dictationId, entry))
    }
    return { results }
  }

  // ── ein Eintrag ────────────────────────────────────────────────────────────

  private async commitEntry(
    ctx: AuthContext,
    scope: Scope,
    dictationId: string,
    entry: CommitEntry,
  ): Promise<DictationCommitResultDto> {
    const draftKind = entry.draft.kind
    if (draftKind === 'CHANGE') return this.commitChange(ctx, scope, dictationId, entry)
    const knownKind = isEntityKind(draftKind) ? draftKind : null

    let prepared: DictationCreateRequest
    try {
      prepared = prepare(entry, this.clock.now())
    } catch (error) {
      // Schon einmal übernommen und seither bearbeitet: das Gespeicherte
      // zählt, nicht der neue Stand der Karte (sonst stünde ein angelegter
      // Eintrag rot da).
      const stored = await this.storedResult(this.dataSource, scope, entry.entryId).catch(
        () => null,
      )
      if (stored && stored.status !== 'FAILED') return stored
      return this.failed(entry, knownKind, error)
    }

    for (let attempt = 0; ; attempt++) {
      try {
        return await this.changeFeed.inTransaction((wc) =>
          this.writeEntry(ctx, wc, scope, dictationId, entry.entryId, prepared),
        )
      } catch (error) {
        // Einmal wiederholen: die zweite Runde findet den gleichzeitig
        // angelegten Laden. Die erste Runde ist samt Zeile zurückgerollt.
        if (attempt === 0 && (isShopNameConflict(error) || isTransactionConflict(error))) continue
        return this.failed(entry, prepared.kind, error)
      }
    }
  }

  /**
   * Eine Änderungskarte (`docs/spec-diktat-aendern.md`, 11.1): Vorprüfung
   * ohne Datenbank, dann in **einer** Transaktion Zeile, Ziel sperren,
   * «vorher» vergleichen, Fachdienst, `dictation_changes`.
   */
  private async commitChange(
    ctx: AuthContext,
    scope: Scope,
    dictationId: string,
    entry: CommitEntry,
  ): Promise<DictationCommitResultDto> {
    let prepared: PreparedChange
    try {
      prepared = prepareChange(entry)
    } catch (error) {
      const stored = await this.storedResult(this.dataSource, scope, entry.entryId).catch(
        () => null,
      )
      if (stored && stored.status !== 'FAILED') return stored
      return this.failed(entry, kindOfChange(entry), error)
    }

    for (let attempt = 0; ; attempt++) {
      try {
        return await this.changeFeed.inTransaction(async (wc) => {
          const db = wc.manager
          // Vor allem anderen (`task-lock.ts`): Was folgt, trifft oft mehrere Aufgaben.
          await lockTaskGraph(db, scope.workspaceId)
          const inserted = await db.query<Array<{ entry_id: string }>>(
            `INSERT INTO dictation_entries (entry_id, dictation_id, workspace_id, user_id, kind, op)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (entry_id) DO NOTHING
             RETURNING entry_id`,
            [entry.entryId, dictationId, scope.workspaceId, ctx.userId, prepared.kind, prepared.op],
          )
          if (inserted.length === 0) {
            const stored = await this.storedResult(db, scope, entry.entryId)
            if (stored) return stored
            throw new DictationCommitFailure('ENTRY_TAKEN', ENTRY_TAKEN_MESSAGE)
          }
          const createdShopIds: string[] = []
          const result = await this.changes.write(
            ctx,
            wc,
            scope,
            entry.entryId,
            prepared,
            (input, path) =>
              this.resolveChangeShop(ctx, wc, scope.workspaceId, input, path, createdShopIds),
          )
          if (createdShopIds.length > 0) {
            await db.query(
              `UPDATE dictation_entries SET created_shop_ids = $2::uuid[] WHERE entry_id = $1`,
              [entry.entryId, createdShopIds],
            )
          }
          return { ...result, createdShopIds }
        })
      } catch (error) {
        if (attempt === 0 && (isShopNameConflict(error) || isTransactionConflict(error))) continue
        return this.failed(entry, prepared.kind, error)
      }
    }
  }

  /** Ein Laden einer Änderung: bestehender im Mandanten, sonst neu (wie beim Anlegen). */
  private async resolveChangeShop(
    ctx: AuthContext,
    wc: WriteContext,
    workspaceId: string,
    input: DictationShopInput,
    path: string,
    createdShopIds: string[],
  ): Promise<string> {
    await this.assertShopsExist(wc.manager, workspaceId, [{ input, path }])
    return this.resolveShop(ctx, wc, workspaceId, input, path, createdShopIds)
  }

  /** Alles in **einer** Transaktion; jede Ausnahme rollt den ganzen Eintrag zurück. */
  private async writeEntry(
    ctx: AuthContext,
    wc: WriteContext,
    scope: Scope,
    dictationId: string,
    entryId: string,
    prepared: DictationCreateRequest,
  ): Promise<DictationCommitResultDto> {
    const db = wc.manager
    // Vor allem anderen (`task-lock.ts`): Eine Aufgabe kommt oft mit Schritten.
    await lockTaskGraph(db, scope.workspaceId)
    /*
     * Dann die Zeile: läuft dieselbe `entryId` gleichzeitig ein zweites Mal,
     * wartet dieses INSERT am Schlüssel und sieht danach die festgeschriebene
     * Zeile (bzw. legt an, wenn die erste Transaktion zurückrollte).
     */
    const inserted = await db.query<Array<{ entry_id: string }>>(
      `INSERT INTO dictation_entries (entry_id, dictation_id, workspace_id, user_id, kind)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (entry_id) DO NOTHING
       RETURNING entry_id`,
      [entryId, dictationId, scope.workspaceId, ctx.userId, prepared.kind],
    )
    if (inserted.length === 0) {
      const stored = await this.storedResult(db, scope, entryId)
      if (stored) return stored
      throw new DictationCommitFailure('ENTRY_TAKEN', ENTRY_TAKEN_MESSAGE)
    }

    const createdShopIds: string[] = []
    const { entityId, relisted } = await this.create(
      ctx,
      wc,
      scope.workspaceId,
      prepared,
      createdShopIds,
    )

    await db.query(
      `UPDATE dictation_entries
          SET entity_id = $2, relisted = $3, created_shop_ids = $4::uuid[]
        WHERE entry_id = $1`,
      [entryId, entityId, relisted, createdShopIds],
    )
    return {
      entryId,
      status: relisted ? 'RELISTED' : 'CREATED',
      kind: prepared.kind,
      id: entityId,
      createdShopIds,
      noop: false,
      undoable: false,
      error: null,
    }
  }

  /** Läden auflösen, mit dem vollen Create-Schema prüfen, über `createWithin` anlegen. */
  private async create(
    ctx: AuthContext,
    wc: WriteContext,
    workspaceId: string,
    prepared: DictationCreateRequest,
    createdShopIds: string[],
  ): Promise<{ entityId: string; relisted: boolean }> {
    switch (prepared.kind) {
      case 'TASK': {
        // Orte der Aufgabe und Gänge: bestehende prüfen, neue anlegen, alles in dieser Transaktion.
        const { places, steps = [], ...rest } = prepared.request
        const inputs = places ?? []
        await this.assertShopsExist(wc.manager, workspaceId, [
          ...inputs.map((input) => ({ input, path: 'places' })),
          ...steps.flatMap(({ shop }) => (shop ? [{ input: shop, path: 'steps' }] : [])),
        ])
        const placeIds: string[] = []
        for (const input of inputs) {
          const id = await this.resolveShop(ctx, wc, workspaceId, input, 'places', createdShopIds)
          if (!placeIds.includes(id)) placeIds.push(id)
        }
        const plan: StepPlan[] = []
        for (const { shop, ...step } of steps) {
          const shopId = shop
            ? await this.resolveShop(ctx, wc, workspaceId, shop, 'steps', createdShopIds)
            : null
          plan.push({ ...step, shopId })
        }
        const card = { ...rest, ...(placeIds.length > 0 ? { placeIds } : {}) }
        const request = validated(createTaskSchema, {
          ...card,
          ...(rest.templateId
            ? await this.templateFields(wc.manager, workspaceId, rest.templateId, card)
            : {}),
        })
        const task = await this.tasks.createWithin(ctx, wc, request, { steps: plan })
        return { entityId: task.id, relisted: false }
      }
      case 'EVENT': {
        const placeId = await this.eventPlaceId(
          wc.manager,
          workspaceId,
          prepared.request.placeId ?? null,
          prepared.request.location ?? null,
        )
        const request = validated(createEventSchema, {
          ...prepared.request,
          placeId: placeId ?? undefined,
        })
        const event = await this.events.createWithin(ctx, wc, request)
        return { entityId: event.id, relisted: false }
      }
      case 'ITEM': {
        const { shops, ...rest } = prepared.request
        const inputs = shops ?? []
        await this.assertShopsExist(
          wc.manager,
          workspaceId,
          inputs.map((input) => ({ input, path: 'shops' })),
        )
        const ids: string[] = []
        for (const input of inputs) {
          const id = await this.resolveShop(ctx, wc, workspaceId, input, 'shops', createdShopIds)
          // Zwei Namen, die auf denselben Laden führen («Coop» und «coop»): einmal.
          if (!ids.includes(id)) ids.push(id)
        }
        const request = validated(createProcurementItemSchema, {
          ...rest,
          ...(shops === undefined ? {} : { shops: ids.map((shopId) => ({ shopId })) }),
        })
        const outcome = await this.items.createWithin(ctx, wc, request)
        return { entityId: outcome.itemId, relisted: outcome.relisted }
      }
      case 'SHIPMENT': {
        const { shopId, pickupShopId, ...rest } = prepared.request
        const refs = [
          { input: shopId, path: 'merchant' },
          { input: pickupShopId, path: 'pickupPlace' },
        ].filter((ref): ref is { input: DictationShopInput; path: string } => ref.input != null)
        await this.assertShopsExist(wc.manager, workspaceId, refs)
        const resolved: Record<string, string> = {}
        for (const ref of refs) {
          resolved[ref.path] = await this.resolveShop(
            ctx,
            wc,
            workspaceId,
            ref.input,
            ref.path,
            createdShopIds,
          )
        }
        const request = validated(createShipmentSchema, {
          ...rest,
          ...(shopId === undefined ? {} : { shopId: resolved.merchant ?? null }),
          ...(pickupShopId === undefined ? {} : { pickupShopId: resolved.pickupPlace ?? null }),
        })
        const outcome = await this.shipments.createWithin(ctx, wc, request)
        return { entityId: outcome.shipmentId, relisted: false }
      }
    }
  }

  /**
   * Was die Vorlage der Aufgabe mitgibt, im heutigen Stand: nur, was auf der
   * Karte leer ist, nie gemischt. Gibt es sie nicht mehr oder hat sie keine
   * Schritte mehr, scheitert die Karte: Eine Aufgabe ohne die gezeigten Schritte
   * hat niemand bestätigt.
   */
  private async templateFields(
    db: Db,
    workspaceId: string,
    templateId: string,
    card: Record<string, unknown>,
  ): Promise<TaskTemplatePayload> {
    const template = await findTaskTemplate(db, workspaceId, templateId)
    const root = template?.stepCount
      ? await templateRootPayload(db, workspaceId, template.id)
      : null
    if (root === null) {
      throw new DictationCommitFailure('TEMPLATE_GONE', TEMPLATE_GONE_MESSAGE, 'template')
    }
    const open = Object.entries(root).filter(([field]) => {
      const value = card[field]
      return value === undefined || value === null || (Array.isArray(value) && value.length === 0)
    })
    const fields = Object.fromEntries(open) as TaskTemplatePayload
    if (fields.placeIds) {
      fields.placeIds = await livingPlaceIds(db, workspaceId, fields.placeIds)
    }
    return fields
  }

  /**
   * Der Ort eines diktierten Termins (Paket D1): der gewählte Ort, solange er
   * im Mandanten und nicht im Papierkorb ist; sonst ein Ort, dessen Name genau
   * dem Text entspricht (Gross/Klein und Rand egal). Kein Treffer: `null`,
   * der Text bleibt ein freier Ort. Termine legen nie Orte an.
   */
  private async eventPlaceId(
    db: Db,
    workspaceId: string,
    placeId: string | null,
    location: string | null,
  ): Promise<string | null> {
    if (placeId !== null && UUID_RE.test(placeId)) {
      const rows = await db.query<Array<{ id: string }>>(
        `SELECT id FROM shops WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
        [placeId, workspaceId],
      )
      if (rows[0]) return rows[0].id
    }
    const text = location?.trim() ?? ''
    if (text === '') return null
    const rows = await db.query<Array<{ id: string }>>(
      `SELECT id FROM shops
        WHERE workspace_id = $1 AND deleted_at IS NULL AND lower(btrim(name)) = lower($2)
        ORDER BY created_at, id
        LIMIT 1`,
      [workspaceId, text],
    )
    return rows[0]?.id ?? null
  }

  /** Jeder bestehende Laden (`{ shopId }`) im Mandanten und nicht gelöscht, sonst `SHOP_DELETED`. */
  private async assertShopsExist(
    db: Db,
    workspaceId: string,
    refs: ReadonlyArray<{ input: DictationShopInput; path: string }>,
  ): Promise<void> {
    const wanted = refs.flatMap((ref) =>
      'shopId' in ref.input ? [{ id: ref.input.shopId, path: ref.path }] : [],
    )
    if (wanted.length === 0) return
    const ids = [...new Set(wanted.map((ref) => ref.id).filter((id) => UUID_RE.test(id)))]
    const rows =
      ids.length === 0
        ? []
        : await db.query<Array<{ id: string }>>(
            `SELECT id FROM shops
              WHERE workspace_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL`,
            [workspaceId, ids],
          )
    const found = new Set(rows.map((row) => row.id.toLowerCase()))
    const missing = wanted.find((ref) => !found.has(ref.id.toLowerCase()))
    if (missing) {
      throw new DictationCommitFailure(
        'SHOP_DELETED',
        DICTATION_FLAG_TEXTS.SHOP_DELETED,
        missing.path,
      )
    }
  }

  /**
   * Ein Ortsbezug → Orts-Id. Ein neuer Ort gilt als vorhanden, wenn ein
   * nicht gelöschter Ort gleichen Namens existiert (`lower(name)`, die Regel
   * des Eindeutigkeitsindex; seine Art bleibt); sonst wird er angelegt
   * (`STORE`, Entscheid 18; `ONLINE`, wenn die KI ihn als online erkannt hat).
   * In derselben Transaktion sieht die Suche auch, was dieser Eintrag schon
   * angelegt hat.
   */
  private async resolveShop(
    ctx: AuthContext,
    wc: WriteContext,
    workspaceId: string,
    input: DictationShopInput,
    path: string,
    createdShopIds: string[],
  ): Promise<string> {
    if ('shopId' in input) return input.shopId
    // Neu als Online-Ort nur, wenn die KI ihn so erkannt hat — nie als Abholort (E11).
    const kind = input.online === true && path !== 'pickupPlace' ? 'ONLINE' : 'STORE'
    const shopRequest = createShopSchema.safeParse({ name: input.newShop, kind })
    if (!shopRequest.success) {
      throw new DictationCommitFailure(
        'INVALID',
        shopRequest.error.issues[0]?.message ?? SAVE_FAILED,
        path,
      )
    }
    const name = shopRequest.data.name.trim()
    const rows = await wc.manager.query<Array<{ id: string }>>(
      `SELECT id FROM shops
        WHERE workspace_id = $1 AND deleted_at IS NULL AND lower(name) = lower($2)
        ORDER BY created_at, id
        LIMIT 1`,
      [workspaceId, name],
    )
    const existing = rows[0]
    if (existing) return existing.id
    const shop = await this.shops.createWithin(ctx, wc, { ...shopRequest.data, name })
    createdShopIds.push(shop.id)
    return shop.id
  }

  /**
   * Das gespeicherte Ergebnis einer schon übernommenen Karte; `null`, wenn es
   * keine Zeile gibt. Eine Zeile eines anderen Mandanten → `FAILED
   * ENTRY_TAKEN` ohne weitere Angaben (verrät nichts).
   */
  private async storedResult(
    db: Db,
    scope: Scope,
    entryId: string,
  ): Promise<DictationCommitResultDto | null> {
    const rows = await db.query<
      Array<{
        workspace_id: string
        kind: DictationEntityKind
        op: 'CREATE' | 'UPDATE' | 'DONE' | 'DELETE'
        entity_id: string | null
        relisted: boolean
        created_shop_ids: string[]
      }>
    >(
      `SELECT workspace_id, kind, op, entity_id, relisted,
              created_shop_ids::text[] AS created_shop_ids
         FROM dictation_entries
        WHERE entry_id = $1`,
      [entryId],
    )
    const row = rows[0]
    if (!row) return null
    const taken: DictationCommitResultDto = {
      entryId,
      status: 'FAILED',
      kind: null,
      id: null,
      createdShopIds: [],
      noop: false,
      undoable: false,
      error: { code: 'ENTRY_TAKEN', message: ENTRY_TAKEN_MESSAGE, path: null },
    }
    if (row.workspace_id !== scope.workspaceId) return taken
    if ((row.op ?? 'CREATE') !== 'CREATE') {
      // Änderungen: das Ergebnis steht in `dictation_changes` (Idempotenz je entryId).
      return (await this.changes.stored(db, entryId, row.created_shop_ids ?? [])) ?? taken
    }
    if (row.entity_id === null) return taken
    return {
      entryId,
      status: row.relisted ? 'RELISTED' : 'CREATED',
      kind: row.kind,
      id: row.entity_id,
      createdShopIds: row.created_shop_ids ?? [],
      noop: false,
      undoable: false,
      error: null,
    }
  }

  private failed(
    entry: CommitEntry,
    kind: DictationEntityKind | null,
    error: unknown,
  ): DictationCommitResultDto {
    const mapped = commitErrorOf(error)
    if (mapped.code === 'ERROR') {
      // Nur Kennung, Art und Klasse: nie Inhalt der Karte, nie die Meldung.
      const errorClass =
        error instanceof Error
          ? error.constructor.name
          : typeof error === 'object'
            ? 'Objekt'
            : typeof error
      this.logger.warn(
        `Übernehmen fehlgeschlagen: entryId=${entry.entryId} Art=${kind ?? '-'} Fehlerklasse=${errorClass}`,
      )
    }
    const isTaken = mapped.code === 'ENTRY_TAKEN'
    return {
      entryId: entry.entryId,
      status: 'FAILED',
      kind: isTaken ? null : kind,
      id: null,
      createdShopIds: [],
      noop: false,
      undoable: false,
      error: isTaken
        ? { code: 'ENTRY_TAKEN', message: ENTRY_TAKEN_MESSAGE, path: null }
        : { ...mapped, path: kind ? draftFieldOf(kind, mapped.path) : mapped.path },
    }
  }
}

// ── Vorprüfung ohne Datenbank ────────────────────────────────────────────────

/**
 * Entwurf voll prüfen und in einen Create-Request übersetzen; wirft
 * `DictationCommitFailure('INVALID', …)` mit dem Feld der Karte als Pfad.
 * Hinweis- und Karten ohne Art scheitern hier und legen nichts an.
 */
function prepare(entry: CommitEntry, now: Date): DictationCreateRequest {
  const kind = entry.draft.kind
  if (kind === 'CHANGE_NOTICE') {
    throw new DictationCommitFailure('INVALID', CHANGE_NOTICE_MESSAGE, 'kind')
  }
  if (!isEntityKind(kind)) {
    throw new DictationCommitFailure('INVALID', DICTATION_FLAG_TEXTS.KIND_MISSING, 'kind')
  }
  const parsed = dictationCommittableDraftSchema.safeParse(entry.draft)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new DictationCommitFailure(
      'INVALID',
      issue?.message ?? SAVE_FAILED,
      issue && issue.path.length > 0 ? issue.path.map(String).join('.') : null,
    )
  }
  // Wie beim Aufteilen begrenzt: ein Zeitpunkt weit in der Zukunft oder
  // Vergangenheit (`readyAt` einer Sendung «liegt bereit») gilt als jetzt.
  const dictatedAt = effectiveDictatedAt(new Date(entry.dictatedAt), now)
  const result = draftToCreateRequest(parsed.data, { dictatedAt })
  if (!result.ok) {
    const issue = result.issues[0]
    throw new DictationCommitFailure('INVALID', issue?.message ?? SAVE_FAILED, issue?.path || null)
  }
  return result.value
}

/**
 * Änderungskarte voll prüfen (ohne Datenbank): Schema, Marken neu, Operation
 * und gewählter Eintrag unter den Kandidaten, keine rote Marke. Wirft
 * `DictationCommitFailure('INVALID', …)` mit dem Feld der Karte als Pfad.
 */
function prepareChange(entry: CommitEntry): PreparedChange {
  const parsed = dictationChangeDraftSchema.safeParse(entry.draft)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new DictationCommitFailure(
      'INVALID',
      issue?.message ?? SAVE_FAILED,
      issue && issue.path.length > 0 ? issue.path.map(String).join('.') : null,
    )
  }
  const draft = validateChangeDraft(parsed.data)
  if (draft.op === null) {
    throw new DictationCommitFailure('INVALID', DICTATION_FLAG_TEXTS.OP_MISSING, 'op')
  }
  const selected = selectedCandidate(draft)
  if (selected === null) {
    throw new DictationCommitFailure('INVALID', DICTATION_FLAG_TEXTS.TARGET_CHOOSE, 'target')
  }
  if (isRedChange(draft)) {
    const red = draft.flags.find((f) => f.level === 'INVALID' || f.level === 'PAST')
    const code = red?.code ?? 'TARGET_CHOOSE'
    throw new DictationCommitFailure(
      code === 'DELIVERY_WINDOW' ? 'DELIVERY_WINDOW' : 'INVALID',
      DICTATION_FLAG_TEXTS[code],
      red?.field ?? null,
    )
  }
  return {
    op: draft.op,
    kind: selected.entityKind,
    key: selected.entityId,
    before: selected.before,
    draft,
  }
}

/** Die Art einer Änderungskarte für die Fehlermeldung (ohne volle Prüfung). */
function kindOfChange(entry: CommitEntry): DictationEntityKind | null {
  const parsed = dictationChangeDraftSchema.safeParse(entry.draft)
  if (!parsed.success) return null
  return selectedCandidate(parsed.data)?.entityKind ?? parsed.data.targetKind
}

function isEntityKind(kind: string): kind is DictationEntityKind {
  return (DICTATION_ENTITY_KINDS as readonly string[]).includes(kind)
}

/**
 * Prüft mit dem vollen Create-Schema; bei Fehlern dasselbe 400 wie die Pipe
 * (`{ message, errors: [{ path, code, message }] }`), damit `commitErrorOf`
 * den Pfad findet.
 */
function validated<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  throw new BadRequestException({
    message: 'Die übermittelten Daten sind ungültig.',
    errors: result.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      code: issue.code,
      message: issue.message,
    })),
  })
}

// ── Antwortkörper der Nest-Ausnahmen lesen ───────────────────────────────────

function messageOf(body: unknown): string | null {
  if (typeof body === 'string') return body
  if (typeof body !== 'object' || body === null) return null
  const message = (body as { message?: unknown }).message
  if (typeof message === 'string') return message
  if (Array.isArray(message) && typeof message[0] === 'string') return message[0]
  return null
}

function codeOf(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null
  const code = (body as { code?: unknown }).code
  return typeof code === 'string' && code !== '' ? code : null
}

function firstIssueOf(body: unknown): { path: string; message: string } | null {
  if (typeof body !== 'object' || body === null) return null
  const errors = (body as { errors?: unknown }).errors
  if (!Array.isArray(errors) || errors.length === 0) return null
  const first = errors[0] as { path?: unknown; message?: unknown }
  return {
    path: typeof first.path === 'string' ? first.path : '',
    message: typeof first.message === 'string' ? first.message : '',
  }
}
