import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common'
import {
  DICTATION_UNDO_TTL_HOURS,
  alreadyDone,
  applyChange,
  changeToRequest,
  parseInstanceKey,
  revertRequest,
  sameTouched,
  statusOf,
  updateEventSchema,
  updateProcurementItemSchema,
  updateShipmentSchema,
  updateTaskSchema,
  type DictationChangeAction,
  type DictationChangeDraft,
  type DictationChangeOp,
  type DictationChangeShopInput,
  type DictationCommitResultDto,
  type DictationEntityKind,
  type DictationTargetSnapshot,
  type DictationUndoResponse,
  type DictationUndoResultDto,
  type DictationUndoStatus,
  type TouchedField,
  type TrashEntityType,
} from '@planner/shared'
import { type EntityManager } from 'typeorm'
import { type z } from 'zod'
import { ChangeFeedService, type WriteContext } from '../activity/change-feed.service'
import { type AuthContext } from '../auth/auth-context'
import { AccessScopeService, type Scope } from '../common/access-scope.service'
import { EventsService } from '../events/events.service'
import { ItemsService } from '../procurement/items.service'
import { ShipmentsService } from '../procurement/shipments.service'
import { TasksService } from '../tasks/tasks.service'
import { TrashService } from '../trash/trash.service'
import { DICTATION_CLOCK, type DictationClock } from './dictation-clock'
import { DictationTargetsService } from './dictation-targets.service'

/**
 * Änderungen per Diktat übernehmen und zurücknehmen
 * (`docs/spec-diktat-aendern.md`, 11 und 12).
 *
 * Jede Änderung läuft über dieselben Fachdienste wie von Hand (`…Within` in
 * der Transaktion des Eintrags): Rechte, Mandant, Aktivitätsprotokoll,
 * Automatisierungs-Auslöser und Folgen bleiben gleich. Ob ein Eintrag
 * inzwischen geändert wurde, prüft der Server an den Werten der berührten
 * Felder (E6), nicht an `updated_at` oder `version`.
 */

/** Ein fachliches Scheitern einer Änderung (Code, Meldung, Feld der Karte). */
export class DictationChangeFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly path: string | null = null,
  ) {
    super(message)
    this.name = 'DictationChangeFailure'
  }
}

export const CHANGE_MESSAGES = {
  TARGET_GONE: 'Der Eintrag ist nicht mehr da (gelöscht oder erledigt).',
  CHANGED_MEANWHILE: 'Der Eintrag wurde inzwischen geändert. Bitte die Karte prüfen.',
  OPEN_SUBTASKS: 'Die Aufgabe hat noch offene Unteraufgaben. Bitte in der Aufgabe abschliessen.',
  DELIVERY_WINDOW: 'Lieferfenster bei der Sendung entfernen.',
  UNDO_DONE: 'Zurückgenommen.',
  UNDO_ALREADY: 'Schon so, nichts zurückzunehmen.',
  UNDO_CONFLICT: 'inzwischen geändert',
  UNDO_GONE: 'nicht mehr vorhanden',
  UNDO_EXPIRED: 'Zu spät: Änderungen lassen sich 24 Stunden lang zurücknehmen.',
  UNDO_FAILED: 'Das liess sich nicht rückgängig machen.',
  UNDO_NOOP: 'Es gab nichts zurückzunehmen.',
} as const

/** Was eine Änderungskarte nach der Vorprüfung trägt. */
export interface PreparedChange {
  op: DictationChangeOp
  kind: DictationEntityKind
  key: string
  before: DictationTargetSnapshot
  draft: DictationChangeDraft
}

/** Ein Laden aus dem Diktat → Laden-Id (legt neue an; Weg des Commit-Dienstes). */
export type ShopResolver = (input: DictationChangeShopInput, path: string) => Promise<string>

/** Was in `dictation_changes.undo` steht. */
export interface DictationUndoData {
  touched: TouchedField[]
  before: DictationTargetSnapshot
  after: DictationTargetSnapshot | null
  /** Die an Beschreibung bzw. Notiz angehängte Zeile (wird beim Rückgängig entfernt). */
  noteAppend: string | null
  /** Serienvorkommen übersprungen. */
  occurrence?: { seriesId: string; occurrenceStart: string; overrideEntityId: string | null }
  /** Läden eines Artikels vorher, mit Preis und Link. */
  shopRows?: Array<{ shopId: string; priceRappen: number | null; url: string | null }>
}

const STATUS_OF_OP: Record<DictationChangeOp, 'CHANGED' | 'DONE' | 'DELETED'> = {
  UPDATE: 'CHANGED',
  DONE: 'DONE',
  DELETE: 'DELETED',
}

const TRASH_TYPE: Record<DictationEntityKind, TrashEntityType> = {
  TASK: 'TASK',
  EVENT: 'EVENT',
  ITEM: 'PROCUREMENT_ITEM',
  SHIPMENT: 'SHIPMENT',
}

/**
 * Entscheid für «Rückgängig» aus Schnappschüssen (rein, `docs/spec-diktat-aendern.md`, 12.3):
 * `UNDO` = die Gegen-Aktion ausführen.
 */
export function undoDecision(
  op: DictationChangeOp,
  now: DictationTargetSnapshot | null,
  data: Pick<DictationUndoData, 'after' | 'touched'>,
  extra: { noteStillThere?: boolean; inTrash?: boolean } = {},
): 'UNDO' | 'ALREADY' | 'CONFLICT' | 'GONE' {
  if (op === 'DELETE') {
    if (extra.inTrash) return 'UNDO'
    return now !== null ? 'ALREADY' : 'GONE'
  }
  if (now === null || data.after === null) return 'GONE'
  if (op === 'DONE') {
    if (!alreadyDone(now)) return 'ALREADY'
    return statusOf(now) === statusOf(data.after) ? 'UNDO' : 'CONFLICT'
  }
  if (!sameTouched(now, data.after, data.touched)) return 'CONFLICT'
  if (data.touched.includes('ready')) {
    if (now.kind !== 'SHIPMENT' || now.shipmentType !== 'READY' || now.done) return 'CONFLICT'
  }
  if (data.touched.includes('note') && extra.noteStillThere === false) return 'CONFLICT'
  return 'UNDO'
}

function appendNote(old: string | null, line: string): string {
  const base = (old ?? '').replace(/\s+$/, '')
  return base === '' ? line : `${base}\n\n${line}`
}

/** Die angehängte Zeile wieder entfernen; `null`, wenn sie nicht mehr am Ende steht. */
export function removeAppendedNote(current: string | null, line: string): string | null | false {
  const text = current ?? ''
  if (!text.endsWith(line)) return false
  const rest = text.slice(0, text.length - line.length).replace(/\s+$/, '')
  return rest === '' ? null : rest
}

function validated<T>(schema: z.ZodType<T>, value: unknown, path: string | null = null): T {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  throw new DictationChangeFailure(
    'INVALID',
    issue?.message ?? 'Die Änderung ist ungültig.',
    issue && issue.path.length > 0 ? issue.path.map(String).join('.') : path,
  )
}

@Injectable()
export class DictationChangeService {
  private readonly logger = new Logger('Diktat')

  constructor(
    private readonly scopes: AccessScopeService,
    private readonly changeFeed: ChangeFeedService,
    private readonly targets: DictationTargetsService,
    private readonly tasks: TasksService,
    private readonly events: EventsService,
    private readonly items: ItemsService,
    private readonly shipments: ShipmentsService,
    private readonly trash: TrashService,
    @Inject(DICTATION_CLOCK) private readonly clock: DictationClock,
  ) {}

  // ── Übernehmen ─────────────────────────────────────────────────────────────

  /**
   * Eine Änderung in der Transaktion des Eintrags (die Zeile in
   * `dictation_entries` hat der Aufrufer schon eingefügt). Jede Ausnahme
   * rollt den ganzen Eintrag zurück.
   */
  async write(
    ctx: AuthContext,
    wc: WriteContext,
    scope: Scope,
    entryId: string,
    prepared: PreparedChange,
    resolveShop: ShopResolver,
  ): Promise<DictationCommitResultDto> {
    const db = wc.manager
    const { op, kind, key, before, draft } = prepared
    const loaded = await this.targets.load(ctx, scope, kind, key, {
      db,
      lock: true,
      includeClosed: true,
    })
    if (loaded === null) {
      if (
        op === 'DELETE' &&
        ((await this.targets.inTrash(db, scope.workspaceId, kind, key)) ||
          (kind === 'EVENT' && (await occurrenceSkipped(db, scope.workspaceId, key))))
      ) {
        return this.record(db, ctx, scope, entryId, prepared, null, true, null)
      }
      throw new DictationChangeFailure('TARGET_GONE', CHANGE_MESSAGES.TARGET_GONE, 'target')
    }
    const now = loaded.input.snapshot
    if (op === 'DONE' && alreadyDone(now)) {
      return this.record(db, ctx, scope, entryId, prepared, loaded.rowId, true, null)
    }
    if (alreadyDone(now) && !(now.kind === 'EVENT')) {
      throw new DictationChangeFailure(
        'CHANGED_MEANWHILE',
        CHANGE_MESSAGES.CHANGED_MEANWHILE,
        'target',
      )
    }
    const planned = applyChange(before, op, draft.changes)
    if (!sameTouched(now, before, planned.touched)) {
      throw new DictationChangeFailure(
        'CHANGED_MEANWHILE',
        CHANGE_MESSAGES.CHANGED_MEANWHILE,
        'target',
      )
    }
    const request = changeToRequest(now, op, draft.changes)
    if (!request.ok) {
      const issue = request.issues[0]
      if (issue?.path === 'op' && now.kind === 'EVENT' && now.deliveryWindow) {
        throw new DictationChangeFailure('DELIVERY_WINDOW', CHANGE_MESSAGES.DELIVERY_WINDOW, 'op')
      }
      throw new DictationChangeFailure(
        'INVALID',
        issue?.message ?? 'Ungültig.',
        issue?.path ?? null,
      )
    }

    const undo: DictationUndoData = {
      touched: request.touched,
      before: now,
      after: request.after,
      noteAppend:
        request.action.op === 'UPDATE' && request.action.noteAppend
          ? request.action.noteAppend
          : null,
    }
    let rowId = loaded.rowId
    const outcome = await this.execute(ctx, wc, key, now, request.action, resolveShop, undo)
    if (outcome.rowId !== undefined) rowId = outcome.rowId
    /*
     * Ein Serienvorkommen hat nach dem Ändern eine Ausweichzeile: Rückgängig
     * spricht diese Zeile an (ihre UUID), nicht mehr den Instanzschlüssel,
     * der nach einer Verschiebung nicht mehr auf das Vorkommen passt.
     */
    const entityKey = kind === 'EVENT' && op !== 'DELETE' && rowId ? rowId : key

    // «Nachher» aus der Datenbank (neue Läden haben jetzt ihre Kennung);
    // Termine werden über den Kalender gelesen und behalten den gerechneten Stand.
    if (op !== 'DELETE' && kind !== 'EVENT') {
      const after = await this.targets.load(ctx, scope, kind, key, { db, includeClosed: true })
      if (after) undo.after = after.input.snapshot
    }
    return this.record(db, ctx, scope, entryId, { ...prepared, key: entityKey }, rowId, false, undo)
  }

  /** Die Aktion über den Fachdienst ausführen. */
  private async execute(
    ctx: AuthContext,
    wc: WriteContext,
    key: string,
    now: DictationTargetSnapshot,
    action: DictationChangeAction,
    resolveShop: ShopResolver,
    undo: DictationUndoData,
  ): Promise<{ rowId?: string | null }> {
    const db = wc.manager
    switch (action.kind) {
      case 'TASK': {
        if (action.op === 'DELETE') {
          await this.tasks.removeWithin(ctx, wc, key)
          return {}
        }
        if (action.op === 'DONE') {
          await this.tasks.completeWithin(ctx, wc, key, {})
          return {}
        }
        if (action.op !== 'UPDATE') return {}
        const { places, ...rest } = action.update
        const update: Record<string, unknown> = { ...rest }
        if (places !== undefined) {
          // Mögliche Orte nachher (Paket D1): bestehende, neue legt der Commit an.
          // Orte, die die Aufgabe schon trägt, bleiben auch aus dem Papierkorb
          // erlaubt (E12) — die Prüfung macht `TasksService` (`usablePlaceIds`).
          const current = await db.query<Array<{ shop_id: string }>>(
            `SELECT shop_id FROM task_places WHERE task_id = $1`,
            [key],
          )
          const kept = new Set(current.map((row) => row.shop_id.toLowerCase()))
          const ids: string[] = []
          for (const input of places) {
            const id =
              'shopId' in input && kept.has(input.shopId.toLowerCase())
                ? input.shopId
                : await resolveShop(input, 'places')
            if (!ids.includes(id)) ids.push(id)
          }
          update.placeIds = ids
        }
        if (action.noteAppend) {
          const rows = await db.query<Array<{ description_md: string | null }>>(
            `SELECT description_md FROM tasks WHERE id = $1`,
            [key],
          )
          update.descriptionMd = appendNote(rows[0]?.description_md ?? null, action.noteAppend)
        }
        await this.tasks.updateWithin(ctx, wc, key, validated(updateTaskSchema, update))
        return {}
      }
      case 'EVENT': {
        if (action.op === 'DELETE') {
          if (now.kind === 'EVENT' && now.deliveryWindow) {
            throw new DictationChangeFailure(
              'DELIVERY_WINDOW',
              CHANGE_MESSAGES.DELIVERY_WINDOW,
              'op',
            )
          }
          const removed = await this.events.removeWithin(ctx, wc, key)
          if (removed.kind === 'occurrence') {
            undo.occurrence = {
              seriesId: removed.seriesId,
              occurrenceStart: removed.occurrenceStart,
              overrideEntityId: removed.overrideEntityId,
            }
            return { rowId: null }
          }
          return { rowId: removed.id }
        }
        if (action.op === 'DONE') {
          const rowId = await this.events.updateOccurrenceWithin(ctx, wc, key, {
            status: 'COMPLETED',
          })
          return { rowId }
        }
        if (action.op !== 'UPDATE') return {}
        const update: Record<string, unknown> = { ...action.update }
        const placeBefore = now.kind === 'EVENT' ? (now.placeId ?? null) : null
        if (typeof update.placeId === 'string' && update.placeId !== placeBefore) {
          /*
           * Neu verknüpfter Ort (Paket D1): liegt er inzwischen im Papierkorb,
           * bleibt sein Name als freier Ort (wie beim Anlegen); sonst trägt
           * `location` seinen Namen. «Nachher» für Rückgängig entsprechend,
           * denn Termine werden nach dem Ändern nicht neu gelesen.
           */
          const rows = /^[0-9a-f-]{36}$/i.test(update.placeId)
            ? await db.query<Array<{ name: string }>>(
                `SELECT name FROM shops WHERE id = $1 AND deleted_at IS NULL`,
                [update.placeId],
              )
            : []
          const place = rows[0]
          if (place) update.location = place.name
          else update.placeId = null
          if (undo.after?.kind === 'EVENT') {
            undo.after = {
              ...undo.after,
              placeId: update.placeId as string | null,
              location: place ? place.name : undo.after.location,
            }
          }
        }
        if (action.noteAppend) {
          const event = await this.events.get(ctx, key)
          update.descriptionMd = appendNote(event.descriptionMd, action.noteAppend)
        }
        const rowId = await this.events.updateOccurrenceWithin(
          ctx,
          wc,
          key,
          validated(updateEventSchema, update),
        )
        return { rowId }
      }
      case 'ITEM': {
        if (action.op === 'DELETE') {
          await this.items.removeWithin(ctx, wc, key)
          return {}
        }
        if (action.op === 'DONE') {
          await this.items.acquireWithin(ctx, wc, key, { acquired: true })
          return {}
        }
        if (action.op !== 'UPDATE') return {}
        const { shops, ...rest } = action.update
        const update: Record<string, unknown> = { ...rest }
        if (shops !== undefined) {
          const existing = await this.shopRowsOf(db, key)
          undo.shopRows = existing
          const ids: string[] = []
          for (const input of shops) {
            const id = await resolveShop(input, 'shops')
            if (!ids.includes(id)) ids.push(id)
          }
          update.shops = ids.map((shopId) => {
            const known = existing.find((row) => row.shopId === shopId)
            return known ? { shopId, priceRappen: known.priceRappen, url: known.url } : { shopId }
          })
        }
        if (action.noteAppend) {
          const rows = await db.query<Array<{ note: string | null }>>(
            `SELECT note FROM procurement_items WHERE id = $1`,
            [key],
          )
          update.note = appendNote(rows[0]?.note ?? null, action.noteAppend)
        }
        await this.items.updateWithin(ctx, wc, key, validated(updateProcurementItemSchema, update))
        return {}
      }
      case 'SHIPMENT': {
        if (action.op === 'DELETE') {
          await this.shipments.removeWithin(ctx, wc, key)
          return {}
        }
        if (action.op === 'DONE') {
          await this.shipments.setDoneWithin(ctx, wc, key, { done: true })
          return {}
        }
        if (action.op !== 'UPDATE') return {}
        const { shopId, pickupShopId, ...rest } = action.update
        const update: Record<string, unknown> = { ...rest }
        if (shopId !== undefined) {
          update.shopId = shopId === null ? null : await resolveShop(shopId, 'merchant')
        }
        let pickupId: string | null | undefined
        if (pickupShopId !== undefined) {
          pickupId = pickupShopId === null ? null : await resolveShop(pickupShopId, 'pickupPlace')
        }
        if (action.noteAppend) {
          const rows = await db.query<Array<{ note: string | null }>>(
            `SELECT note FROM shipments WHERE id = $1`,
            [key],
          )
          update.note = appendNote(rows[0]?.note ?? null, action.noteAppend)
        }
        if (action.ready) {
          // «Liegt bereit» (E4): Abholort und -frist setzt `markReady`.
          const pickupUntil = 'pickupUntil' in update ? update.pickupUntil : null
          delete update.pickupUntil
          if (Object.keys(update).length > 0) {
            await this.shipments.updateWithin(ctx, wc, key, validated(updateShipmentSchema, update))
          }
          const current = now.kind === 'SHIPMENT' ? now : null
          await this.shipments.markReadyWithin(ctx, wc, key, {
            pickupShopId:
              pickupId !== undefined ? pickupId : (current?.pickupPlace?.shopId ?? null),
            pickupUntil: (pickupUntil as string | null) ?? current?.pickupUntil ?? null,
            planPickup: true,
          })
          return {}
        }
        if (pickupId !== undefined) update.pickupShopId = pickupId
        await this.shipments.updateWithin(ctx, wc, key, validated(updateShipmentSchema, update))
        return {}
      }
    }
  }

  private async shopRowsOf(
    db: Pick<EntityManager, 'query'>,
    itemId: string,
  ): Promise<Array<{ shopId: string; priceRappen: number | null; url: string | null }>> {
    const rows = await db.query<
      Array<{ shop_id: string; price_rappen: number | null; url: string | null }>
    >(
      `SELECT pis.shop_id, pis.price_rappen, pis.url
         FROM procurement_item_shops pis
         JOIN shops s ON s.id = pis.shop_id AND s.deleted_at IS NULL
        WHERE pis.item_id = $1
        ORDER BY pis.position`,
      [itemId],
    )
    return rows.map((row) => ({
      shopId: row.shop_id,
      priceRappen: row.price_rappen,
      url: row.url,
    }))
  }

  /** `dictation_changes` und `dictation_entries.entity_id` schreiben; Ergebnis der Karte. */
  private async record(
    db: Pick<EntityManager, 'query'>,
    ctx: AuthContext,
    scope: Scope,
    entryId: string,
    prepared: PreparedChange,
    rowId: string | null,
    noop: boolean,
    undo: DictationUndoData | null,
  ): Promise<DictationCommitResultDto> {
    const status = STATUS_OF_OP[prepared.op]
    const expires = new Date(this.clock.now().getTime() + DICTATION_UNDO_TTL_HOURS * 3_600_000)
    await db.query(
      `INSERT INTO dictation_changes
         (entry_id, workspace_id, user_id, entity_kind, entity_key, op, status, noop, undo,
          undo_expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
      [
        entryId,
        scope.workspaceId,
        ctx.userId,
        prepared.kind,
        prepared.key,
        prepared.op,
        status,
        noop,
        undo === null ? null : JSON.stringify(undo),
        expires,
      ],
    )
    await db.query(`UPDATE dictation_entries SET entity_id = $2 WHERE entry_id = $1`, [
      entryId,
      rowId,
    ])
    return {
      entryId,
      status,
      kind: prepared.kind,
      id: prepared.key,
      createdShopIds: [],
      noop,
      undoable: !noop && undo !== null,
      error: null,
    }
  }

  /** Das gespeicherte Ergebnis einer Änderung (Idempotenz); `null` ohne Zeile. */
  async stored(
    db: Pick<EntityManager, 'query'>,
    entryId: string,
    createdShopIds: string[],
  ): Promise<DictationCommitResultDto | null> {
    const rows = await db.query<
      Array<{
        entity_kind: DictationEntityKind
        entity_key: string
        status: 'CHANGED' | 'DONE' | 'DELETED'
        noop: boolean
        undone_at: Date | null
      }>
    >(
      `SELECT entity_kind, entity_key, status, noop, undone_at
         FROM dictation_changes WHERE entry_id = $1`,
      [entryId],
    )
    const row = rows[0]
    if (!row) return null
    return {
      entryId,
      status: row.status,
      kind: row.entity_kind,
      id: row.entity_key,
      createdShopIds,
      noop: row.noop,
      undoable: !row.noop && row.undone_at === null,
      error: null,
    }
  }

  // ── Rückgängig ─────────────────────────────────────────────────────────────

  /** `POST /capture/dictation/undo`: VIEWER → 403; je Eintrag eigene Transaktion. */
  async undo(ctx: AuthContext, entryIds: readonly string[]): Promise<DictationUndoResponse> {
    const scope = await this.scopes.forUser(ctx)
    scope.assertCanWrite(scope.workspaceId)
    const results: DictationUndoResultDto[] = []
    for (const entryId of entryIds) {
      try {
        results.push(
          await this.changeFeed.inTransaction((wc) => this.undoEntry(ctx, wc, scope, entryId)),
        )
      } catch (error) {
        const errorClass = error instanceof Error ? error.constructor.name : typeof error
        this.logger.warn(`Rückgängig fehlgeschlagen: entryId=${entryId} Fehlerklasse=${errorClass}`)
        const successorInUse = successorInUseMessage(error)
        results.push({
          entryId,
          status: error instanceof UndoConflict || successorInUse ? 'CONFLICT' : 'FAILED',
          title: error instanceof UndoConflict ? error.title : null,
          message:
            successorInUse ??
            (error instanceof UndoConflict
              ? CHANGE_MESSAGES.UNDO_CONFLICT
              : CHANGE_MESSAGES.UNDO_FAILED),
        })
      }
    }
    return { results }
  }

  private async undoEntry(
    ctx: AuthContext,
    wc: WriteContext,
    scope: Scope,
    entryId: string,
  ): Promise<DictationUndoResultDto> {
    const db = wc.manager
    const rows = await db.query<
      Array<{
        workspace_id: string
        entity_kind: DictationEntityKind
        entity_key: string
        op: DictationChangeOp
        noop: boolean
        undo: DictationUndoData | null
        undo_expires_at: Date
        undone_at: Date | null
        undo_status: DictationUndoStatus | null
      }>
    >(
      `SELECT workspace_id, entity_kind, entity_key, op, noop, undo, undo_expires_at, undone_at,
              undo_status
         FROM dictation_changes WHERE entry_id = $1 AND workspace_id = $2 FOR UPDATE`,
      [entryId, scope.workspaceId],
    )
    const row = rows[0]
    if (!row || row.workspace_id !== scope.workspaceId) {
      return { entryId, status: 'GONE', title: null, message: null }
    }
    const title = row.undo?.before.title ?? null
    if (row.undone_at !== null && row.undo_status !== null) {
      return { entryId, status: row.undo_status, title, message: messageOf(row.undo_status) }
    }
    if (row.noop) {
      return { entryId, status: 'ALREADY', title, message: CHANGE_MESSAGES.UNDO_NOOP }
    }
    if (row.undo === null || new Date(row.undo_expires_at).getTime() < this.clock.now().getTime()) {
      return { entryId, status: 'EXPIRED', title, message: CHANGE_MESSAGES.UNDO_EXPIRED }
    }

    const status = await this.revert(
      ctx,
      wc,
      scope,
      row.op,
      row.entity_kind,
      row.entity_key,
      row.undo,
    )
    if (status === 'CONFLICT') throw new UndoConflict(title)
    await db.query(
      `UPDATE dictation_changes SET undone_at = now(), undo_status = $2 WHERE entry_id = $1`,
      [entryId, status],
    )
    return { entryId, status, title, message: messageOf(status) }
  }

  /** Die Gegen-Aktion; `CONFLICT` rollt die Transaktion zurück (über `UndoConflict`). */
  private async revert(
    ctx: AuthContext,
    wc: WriteContext,
    scope: Scope,
    op: DictationChangeOp,
    kind: DictationEntityKind,
    key: string,
    data: DictationUndoData,
  ): Promise<DictationUndoStatus> {
    const db = wc.manager
    if (op === 'DELETE') {
      if (data.occurrence) {
        const outcome = await this.events.restoreOccurrenceWithin(
          ctx,
          wc,
          data.occurrence.seriesId,
          new Date(data.occurrence.occurrenceStart),
          data.occurrence.overrideEntityId,
        )
        return outcome === 'RESTORED' ? 'UNDONE' : outcome
      }
      const inTrash = await this.targets.inTrash(db, scope.workspaceId, kind, key)
      const now = inTrash
        ? null
        : await this.targets.load(ctx, scope, kind, key, { db, includeClosed: true })
      const decision = undoDecision(op, now?.input.snapshot ?? null, data, { inTrash })
      if (decision !== 'UNDO') return decision
      await this.trash.restoreWithin(ctx, wc, TRASH_TYPE[kind], key)
      return 'UNDONE'
    }

    const loaded = await this.targets.load(ctx, scope, kind, key, {
      db,
      lock: true,
      includeClosed: true,
    })
    const now = loaded?.input.snapshot ?? null
    let noteStillThere: boolean | undefined
    let restoredNote: string | null | undefined
    if (op === 'UPDATE' && data.noteAppend && now !== null) {
      const current = await this.noteOf(ctx, kind, key, db)
      const removed = removeAppendedNote(current, data.noteAppend)
      noteStillThere = removed !== false
      if (removed !== false) restoredNote = removed
    }
    const decision = undoDecision(op, now, data, { noteStillThere })
    if (decision === 'CONFLICT') return 'CONFLICT'
    if (decision !== 'UNDO') return decision

    if (op === 'DONE') {
      switch (kind) {
        case 'TASK':
          await this.tasks.reopenWithin(ctx, wc, key)
          break
        case 'EVENT':
          await this.events.updateOccurrenceWithin(ctx, wc, key, {
            status: data.before.kind === 'EVENT' ? data.before.status : 'PLANNED',
          })
          break
        case 'ITEM':
          await this.items.acquireWithin(ctx, wc, key, { acquired: false })
          break
        case 'SHIPMENT':
          await this.shipments.setDoneWithin(ctx, wc, key, { done: false })
          break
      }
      return 'UNDONE'
    }

    // UPDATE: berührte Felder auf «vorher», angehängte Notiz weg, «bereit» zurück.
    const action = revertRequest(data.before, data.touched)
    if (action.op !== 'UPDATE') return 'FAILED'
    const update: Record<string, unknown> = { ...action.update }
    switch (action.kind) {
      case 'TASK':
        if (restoredNote !== undefined) update.descriptionMd = restoredNote
        if (update.places !== undefined) {
          update.placeIds = await this.revertPlaceIds(db, key, update.places, data.before.title)
          delete update.places
        }
        if (Object.keys(update).length > 0) {
          await this.tasks.updateWithin(ctx, wc, key, validated(updateTaskSchema, update))
        }
        break
      case 'EVENT':
        if (restoredNote !== undefined) update.descriptionMd = restoredNote
        // Der Ort vorher liegt inzwischen im Papierkorb bzw. ist weg: sein Name bleibt als freier Ort.
        if (typeof update.placeId === 'string' && !(await this.placeAlive(db, update.placeId))) {
          update.placeId = null
        }
        if (Object.keys(update).length > 0) {
          await this.events.updateOccurrenceWithin(
            ctx,
            wc,
            key,
            validated(updateEventSchema, update),
          )
        }
        break
      case 'ITEM': {
        if (restoredNote !== undefined) update.note = restoredNote
        if (update.shops !== undefined) {
          const rows = data.shopRows ?? []
          const alive = await db.query<Array<{ id: string }>>(
            `SELECT id FROM shops WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`,
            [rows.map((r) => r.shopId)],
          )
          if (alive.length !== rows.length) throw new UndoConflict(data.before.title)
          update.shops = rows
        }
        if (Object.keys(update).length > 0) {
          await this.items.updateWithin(
            ctx,
            wc,
            key,
            validated(updateProcurementItemSchema, update),
          )
        }
        break
      }
      case 'SHIPMENT': {
        if (restoredNote !== undefined) update.note = restoredNote
        const { shopId, pickupShopId, ...rest } = update as {
          shopId?: DictationChangeShopInput | null
          pickupShopId?: DictationChangeShopInput | null
        } & Record<string, unknown>
        const plain: Record<string, unknown> = { ...rest }
        if (shopId !== undefined) plain.shopId = shopId && 'shopId' in shopId ? shopId.shopId : null
        if (pickupShopId !== undefined) {
          plain.pickupShopId = pickupShopId && 'shopId' in pickupShopId ? pickupShopId.shopId : null
        }
        if (data.touched.includes('ready')) {
          await this.shipments.unreadyWithin(ctx, wc, key)
        }
        if (Object.keys(plain).length > 0) {
          await this.shipments.updateWithin(ctx, wc, key, validated(updateShipmentSchema, plain))
        }
        break
      }
    }
    return 'UNDONE'
  }

  /**
   * Die möglichen Orte vorher (Rückgängig, Paket D1). Ein Ort, den die
   * Änderung entfernt hat und der seither im Papierkorb liegt bzw. weg ist,
   * liesse sich nicht wieder verknüpfen: dann «inzwischen geändert». Orte, die
   * die Aufgabe noch trägt, bleiben auch aus dem Papierkorb erlaubt (E12).
   */
  private async revertPlaceIds(
    db: Pick<EntityManager, 'query'>,
    taskId: string,
    places: unknown,
    title: string,
  ): Promise<string[]> {
    const wanted = (Array.isArray(places) ? places : [])
      .map((input: DictationChangeShopInput) => ('shopId' in input ? input.shopId : null))
      .filter((id): id is string => id !== null)
    if (wanted.length === 0) return []
    const usable = await db.query<Array<{ id: string }>>(
      `SELECT s.id FROM shops s
        WHERE s.id = ANY($1::uuid[])
          AND (s.deleted_at IS NULL
               OR EXISTS (SELECT 1 FROM task_places tp WHERE tp.task_id = $2 AND tp.shop_id = s.id))`,
      [wanted, taskId],
    )
    if (usable.length !== new Set(wanted).size) throw new UndoConflict(title)
    return wanted
  }

  private async placeAlive(db: Pick<EntityManager, 'query'>, id: string): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return false
    const rows = await db.query<Array<{ id: string }>>(
      `SELECT id FROM shops WHERE id = $1 AND deleted_at IS NULL`,
      [id],
    )
    return rows.length > 0
  }

  private async noteOf(
    ctx: AuthContext,
    kind: DictationEntityKind,
    key: string,
    db: Pick<EntityManager, 'query'>,
  ): Promise<string | null> {
    switch (kind) {
      case 'TASK': {
        const rows = await db.query<Array<{ v: string | null }>>(
          `SELECT description_md AS v FROM tasks WHERE id = $1`,
          [key],
        )
        return rows[0]?.v ?? null
      }
      case 'EVENT':
        return (await this.events.get(ctx, key)).descriptionMd
      case 'ITEM': {
        const rows = await db.query<Array<{ v: string | null }>>(
          `SELECT note AS v FROM procurement_items WHERE id = $1`,
          [key],
        )
        return rows[0]?.v ?? null
      }
      case 'SHIPMENT': {
        const rows = await db.query<Array<{ v: string | null }>>(
          `SELECT note AS v FROM shipments WHERE id = $1`,
          [key],
        )
        return rows[0]?.v ?? null
      }
    }
  }
}

/** «Inzwischen geändert»: rollt die Transaktion des Rückgängig zurück. */
/**
 * Ein Serienvorkommen, das schon abgesagt ist (SKIPPED-Ausnahme): «löschen»
 * ist dann schon erfüllt — wie eine Zeile, die schon im Papierkorb liegt.
 */
async function occurrenceSkipped(
  db: Pick<EntityManager, 'query'>,
  workspaceId: string,
  key: string,
): Promise<boolean> {
  const parsed = parseInstanceKey(key)
  if (
    !parsed ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(parsed.seriesId)
  ) {
    return false
  }
  const rows = await db.query<Array<{ id: string }>>(
    `SELECT e.id FROM recurrence_exceptions e
       WHERE e.series_id = $1 AND e.workspace_id = $2 AND e.occurrence_start = $3
         AND e.kind = 'SKIPPED'`,
    [parsed.seriesId, workspaceId, parsed.occurrenceStart],
  )
  return rows.length > 0
}

/** Rückgängig von «erledigt», wenn der Nachfolger schon in Gebrauch ist (Spez. 11.3). */
function successorInUseMessage(error: unknown): string | null {
  if (!(error instanceof ConflictException)) return null
  const body = error.getResponse()
  if (typeof body !== 'object' || body === null) return null
  const { code, message } = body as { code?: unknown; message?: unknown }
  if (code !== 'SUCCESSOR_IN_USE') return null
  return typeof message === 'string' ? message : CHANGE_MESSAGES.UNDO_CONFLICT
}

class UndoConflict extends Error {
  constructor(readonly title: string | null) {
    super('inzwischen geändert')
    this.name = 'UndoConflict'
  }
}

function messageOf(status: DictationUndoStatus): string | null {
  switch (status) {
    case 'UNDONE':
      return CHANGE_MESSAGES.UNDO_DONE
    case 'ALREADY':
      return CHANGE_MESSAGES.UNDO_ALREADY
    case 'CONFLICT':
      return CHANGE_MESSAGES.UNDO_CONFLICT
    case 'GONE':
      return CHANGE_MESSAGES.UNDO_GONE
    case 'EXPIRED':
      return CHANGE_MESSAGES.UNDO_EXPIRED
    case 'FAILED':
      return CHANGE_MESSAGES.UNDO_FAILED
  }
}
