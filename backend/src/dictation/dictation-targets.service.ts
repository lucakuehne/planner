import { Inject, Injectable } from '@nestjs/common'
import {
  DICTATION_SNAPSHOT_STEPS,
  TARGET_EVENT_DAYS_AHEAD,
  TARGET_EVENT_HINT_RADIUS,
  TARGET_EVENT_PAST_LIMIT,
  addLocalDays,
  duplicateLabel,
  eachLocalDate,
  endOfLocalDayExclusive,
  eventCandidateDays,
  eventSnapshot,
  itemSnapshot,
  localDateOf,
  parseInstanceKey,
  rankTargets,
  shipmentSnapshot,
  startOfLocalDay,
  taskSnapshot,
  wallClockOf,
  type DictationChangeOp,
  type DictationEntityKind,
  type DictationTargetQuery,
  type DictationTargetsRequest,
  type DictationTargetsResponse,
  type EventDto,
  type PlainDate,
  type StatusCategory,
  type TargetCandidateInput,
} from '@planner/shared'
import { DataSource, type EntityManager } from 'typeorm'
import { type AuthContext } from '../auth/auth-context'
import { CalendarService } from '../calendar/calendar.service'
import { AccessScopeService, type Scope } from '../common/access-scope.service'
import { EventsService } from '../events/events.service'
import { lockTaskWithParent } from '../tasks/task-lock'
import { DICTATION_CLOCK, type DictationClock } from './dictation-clock'
import { eventDayWindows } from './dictation-duplicates.service'

/**
 * Kandidatensuche für Änderungen per Diktat und `POST /capture/dictation/targets`
 * (`docs/spec-diktat-aendern.md`, 8 und 9). Nur lesend, nur im Mandanten,
 * nur offene Einträge (nicht erledigt, nicht gelöscht). SQL schränkt nach
 * Mandant, Zustand und Zeitraum ein; die Ähnlichkeit rechnet `rankTargets`
 * im Code (E5). **Nichts davon geht an Claude.**
 */

/** Eine Suchanfrage, wie sie aus einer Änderungskarte kommt. */
export interface TargetSearch {
  targetKind: DictationEntityKind | null
  query: DictationTargetQuery
  op: DictationChangeOp | null
  ready: boolean
}

/** Ein einzelner Eintrag mit Schnappschuss (für `targets` und das Übernehmen). */
export interface LoadedTarget {
  input: TargetCandidateInput
  /** Die UUID der Zeile (bei gerechneten Serienvorkommen `null`). */
  rowId: string | null
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const pad2 = (n: number) => String(n).padStart(2, '0')
function localTimeOf(instant: Date): string {
  const wall = wallClockOf(instant)
  return `${pad2(wall.hour)}:${pad2(wall.minute)}`
}
/** Kalendertag `days` Tage nach `date` (Zürich). */
function addPlainDays(date: PlainDate, days: number): PlainDate {
  return localDateOf(addLocalDays(startOfLocalDay(date), days))
}

const toIso = (value: Date | string) =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString()

interface TaskRow {
  id: string
  title: string
  earliest_start_at: Date | null
  latest_end_at: Date | null
  estimated_duration_minutes: number | null
  category: StatusCategory
  created_at: Date
  places: Array<{ shopId: string; name: string }>
  errand: boolean
  open_steps: string[]
  parent_id: string | null
  parent_title: string | null
}

interface ItemRow {
  id: string
  name: string
  quantity: string | null
  needed_by: string | null
  acquired_at: Date | null
  created_at: Date
  shops: Array<{ shopId: string; name: string }>
}

interface ShipmentRow {
  id: string
  title: string
  direction: 'IN' | 'OUT'
  out_kind: string | null
  ready_at: Date | null
  done_at: Date | null
  expected_on: string | null
  pickup_until: string | null
  send_by: string | null
  tracking: string | null
  shop_id: string | null
  merchant_name: string | null
  pickup_shop_id: string | null
  pickup_name: string | null
  created_at: Date
}

/*
 * Mögliche Orte (Paket D1) samt Orten im Papierkorb (E12); ein Gang ist eine
 * Aufgabe mit Gang-Ort ausserhalb des Papierkorbs (dann gibt es keine
 * möglichen Orte, sonst löst der Dienst ihn).
 *
 * `open_steps`: die offenen Unteraufgaben, neben denen neue entstünden — bei
 * einer Unteraufgabe die ihrer Elternaufgabe (es gibt genau eine Ebene).
 */
const TASK_SELECT = `SELECT t.id, t.title, t.earliest_start_at, t.latest_end_at,
         t.estimated_duration_minutes, s.category, t.created_at,
         COALESCE(
           (SELECT json_agg(json_build_object('shopId', sp.id, 'name', sp.name)
                            ORDER BY lower(sp.name), sp.id)
              FROM task_places tp JOIN shops sp ON sp.id = tp.shop_id
             WHERE tp.task_id = t.id),
           '[]'::json) AS places,
         EXISTS (SELECT 1 FROM shops sg
                  WHERE sg.id = t.shop_id AND sg.deleted_at IS NULL) AS errand,
         COALESCE(
           (SELECT json_agg(c.title ORDER BY c.sort_order, c.id)
              FROM (SELECT st.id, st.title, st.sort_order
                      FROM tasks st JOIN statuses ss ON ss.id = st.status_id
                     WHERE st.workspace_id = t.workspace_id
                       AND st.parent_task_id = COALESCE(t.parent_task_id, t.id)
                       AND st.deleted_at IS NULL
                       AND ss.category NOT IN ('DONE', 'CANCELLED')
                     ORDER BY st.sort_order, st.id
                     LIMIT ${DICTATION_SNAPSHOT_STEPS}) c),
           '[]'::json) AS open_steps,
         pt.id AS parent_id, pt.title AS parent_title
    FROM tasks t JOIN statuses s ON s.id = t.status_id
    LEFT JOIN tasks pt ON pt.id = t.parent_task_id`

const ITEM_SELECT = `SELECT pi.id, pi.name, pi.quantity, pi.needed_by::text AS needed_by,
         pi.acquired_at, pi.created_at,
         COALESCE(
           (SELECT json_agg(json_build_object('shopId', s.id, 'name', s.name) ORDER BY pis.position)
              FROM procurement_item_shops pis
              JOIN shops s ON s.id = pis.shop_id AND s.deleted_at IS NULL
             WHERE pis.item_id = pi.id),
           '[]'::json) AS shops
    FROM procurement_items pi`

const SHIPMENT_SELECT = `SELECT sh.id, sh.title, sh.direction, sh.out_kind, sh.ready_at, sh.done_at,
         sh.expected_on::text AS expected_on, sh.pickup_until::text AS pickup_until,
         sh.send_by::text AS send_by, sh.tracking, sh.shop_id, m.name AS merchant_name,
         sh.pickup_shop_id, p.name AS pickup_name, sh.created_at
    FROM shipments sh
    LEFT JOIN shops m ON m.id = sh.shop_id
    LEFT JOIN shops p ON p.id = sh.pickup_shop_id`

function taskInput(row: TaskRow, today: PlainDate): TargetCandidateInput {
  const snapshot = taskSnapshot({
    title: row.title,
    earliestStartAt: row.earliest_start_at ? new Date(row.earliest_start_at) : null,
    latestEndAt: row.latest_end_at ? new Date(row.latest_end_at) : null,
    estimatedMinutes: row.estimated_duration_minutes,
    statusCategory: row.category,
    places: row.places ?? [],
    errand: row.errand === true,
    openSteps: row.open_steps ?? [],
    parent: row.parent_id ? { id: row.parent_id, title: row.parent_title ?? '' } : null,
  })
  return {
    entityKind: 'TASK',
    entityId: row.id,
    label: duplicateLabel(
      { entityKind: 'TASK', title: row.title, dueDay: snapshot.dueDate },
      today,
    ),
    snapshot,
    days: [snapshot.fromDate, snapshot.dueDate].filter((d): d is PlainDate => d !== null),
    startTime: null,
    // «das Autowaschen in Hinwil»: die Orte helfen beim Finden.
    shops: snapshot.places.map((place) => place.name),
    seriesId: null,
    startsAt: null,
    createdAt: toIso(row.created_at),
  }
}

function itemInput(row: ItemRow): TargetCandidateInput {
  const snapshot = itemSnapshot({
    name: row.name,
    quantity: row.quantity,
    neededBy: row.needed_by,
    shops: row.shops ?? [],
    acquired: row.acquired_at !== null,
  })
  const shopNames = snapshot.shops.map((shop) => shop.name)
  const label = shopNames.length
    ? `Besorgung ${row.name.trim()} (${shopNames.join(', ')})`
    : `Besorgung ${row.name.trim()}`
  return {
    entityKind: 'ITEM',
    entityId: row.id,
    label: Array.from(label).slice(0, 300).join(''),
    snapshot,
    days: snapshot.neededBy ? [snapshot.neededBy] : [],
    startTime: null,
    shops: shopNames,
    seriesId: null,
    startsAt: null,
    createdAt: toIso(row.created_at),
  }
}

function shipmentInput(row: ShipmentRow, today: PlainDate): TargetCandidateInput {
  const snapshot = shipmentSnapshot({
    title: row.title,
    direction: row.direction,
    outKind: row.out_kind,
    readyAt: row.ready_at,
    done: row.done_at !== null,
    expectedOn: row.expected_on,
    pickupUntil: row.pickup_until,
    sendBy: row.send_by,
    tracking: row.tracking,
    merchant: row.shop_id ? { shopId: row.shop_id, name: row.merchant_name ?? '' } : null,
    pickupPlace: row.pickup_shop_id
      ? { shopId: row.pickup_shop_id, name: row.pickup_name ?? '' }
      : null,
  })
  return {
    entityKind: 'SHIPMENT',
    entityId: row.id,
    label: duplicateLabel({ entityKind: 'SHIPMENT', title: row.title }, today),
    snapshot,
    days: [snapshot.expectedOn, snapshot.pickupUntil, snapshot.sendBy].filter(
      (d): d is PlainDate => d !== null,
    ),
    startTime: null,
    shops: [snapshot.merchant?.name, snapshot.pickupPlace?.name].filter(
      (name): name is string => !!name,
    ),
    seriesId: null,
    startsAt: null,
    createdAt: toIso(row.created_at),
  }
}

/** Kandidat aus einem Termin des Kalenders (Zeile oder gerechnetes Serienvorkommen). */
export function eventInput(event: EventDto, today: PlainDate): TargetCandidateInput {
  const startsAt = new Date(event.startsAt)
  const snapshot = eventSnapshot({
    title: event.title,
    isAllDay: event.isAllDay,
    startDate: event.startDate,
    endDate: event.endDate,
    startsAt,
    endsAt: new Date(event.endsAt),
    location: event.location,
    placeId: event.placeId,
    status: event.status,
    seriesId: event.seriesId,
    deliveryWindow: event.shipmentId !== null,
  })
  const touched = eventCandidateDays(event)
  const startDay = touched[0] ?? localDateOf(startsAt)
  const endDay = touched[touched.length - 1] ?? startDay
  return {
    entityKind: 'EVENT',
    entityId: event.id,
    label: duplicateLabel(
      {
        entityKind: 'EVENT',
        title: event.title,
        isAllDay: event.isAllDay,
        startDay,
        endDay,
        startTime: event.isAllDay ? null : localTimeOf(startsAt),
      },
      today,
    ),
    snapshot,
    days: touched,
    startTime: event.isAllDay ? null : localTimeOf(startsAt),
    shops: event.location ? [event.location] : [],
    seriesId: event.seriesId,
    startsAt: event.startsAt,
    createdAt: toIso(event.createdAt),
  }
}

/** Die Tage, über die für Termine gesucht wird (8.1). */
export function eventSearchDays(
  searches: ReadonlyArray<Pick<TargetSearch, 'query'>>,
  today: PlainDate,
): PlainDate[] {
  const floor = addPlainDays(today, -TARGET_EVENT_PAST_LIMIT)
  const days: PlainDate[] = []
  for (const { query } of searches) {
    let first: PlainDate
    let last: PlainDate
    if (query.day !== null) {
      first = addPlainDays(query.day, -TARGET_EVENT_HINT_RADIUS)
      last = addPlainDays(query.day, TARGET_EVENT_HINT_RADIUS)
    } else {
      first = today
      last = addPlainDays(today, TARGET_EVENT_DAYS_AHEAD)
    }
    if (first < floor) first = floor
    if (last < first) continue
    days.push(...eachLocalDate(first, last))
  }
  return days
}

@Injectable()
export class DictationTargetsService {
  constructor(
    @Inject(DICTATION_CLOCK) private readonly clock: DictationClock,
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly calendar: CalendarService,
    private readonly events: EventsService,
  ) {}

  /** Kandidaten für die gegebenen Suchen, nur die Arten, die sie brauchen. */
  async candidates(
    scope: Scope,
    searches: readonly TargetSearch[],
    today: PlainDate = localDateOf(this.clock.now()),
  ): Promise<TargetCandidateInput[]> {
    const wanted = searches.filter((search) => search.query.title.trim() !== '')
    if (wanted.length === 0) return []
    const kinds = new Set<DictationEntityKind>()
    for (const search of wanted) {
      if (search.targetKind === null) {
        for (const kind of ['TASK', 'EVENT', 'ITEM', 'SHIPMENT'] as const) kinds.add(kind)
      } else {
        kinds.add(search.targetKind)
      }
    }
    const out: TargetCandidateInput[] = []
    const ws = scope.workspaceId
    if (kinds.has('TASK')) {
      const rows = await this.dataSource.query<TaskRow[]>(
        `${TASK_SELECT}
          WHERE t.workspace_id = $1 AND t.deleted_at IS NULL
            AND s.category NOT IN ('DONE', 'CANCELLED')`,
        [ws],
      )
      out.push(...rows.map((row) => taskInput(row, today)))
    }
    if (kinds.has('EVENT')) {
      const eventSearches = wanted.filter((s) => s.targetKind === null || s.targetKind === 'EVENT')
      const events = new Map<string, EventDto>()
      for (const window of eventDayWindows(eventSearchDays(eventSearches, today))) {
        const found = await this.calendar.eventsBetween(
          scope,
          startOfLocalDay(window.first),
          endOfLocalDayExclusive(window.last),
        )
        for (const event of found) if (!events.has(event.id)) events.set(event.id, event)
      }
      out.push(...[...events.values()].map((event) => eventInput(event, today)))
    }
    if (kinds.has('ITEM')) {
      const rows = await this.dataSource.query<ItemRow[]>(
        `${ITEM_SELECT}
          WHERE pi.workspace_id = $1 AND pi.deleted_at IS NULL AND pi.acquired_at IS NULL`,
        [ws],
      )
      out.push(...rows.map(itemInput))
    }
    if (kinds.has('SHIPMENT')) {
      const rows = await this.dataSource.query<ShipmentRow[]>(
        `${SHIPMENT_SELECT}
          WHERE sh.workspace_id = $1 AND sh.deleted_at IS NULL AND sh.done_at IS NULL`,
        [ws],
      )
      out.push(...rows.map((row) => shipmentInput(row, today)))
    }
    return out
  }

  /**
   * Einen Eintrag direkt laden (per Id bzw. Instanzschlüssel), nur im
   * Mandanten und nicht gelöscht; erledigte nur mit `includeClosed`. `lock`
   * sperrt die Zeile (`FOR UPDATE`) in der Transaktion des Aufrufers.
   * `null` heisst «nicht mehr da» — auch bei einem fremden Mandanten (verrät
   * nichts).
   */
  async load(
    ctx: AuthContext,
    scope: Scope,
    kind: DictationEntityKind,
    key: string,
    options: {
      db?: EntityManager
      lock?: boolean
      includeClosed?: boolean
      today?: PlainDate
    } = {},
  ): Promise<LoadedTarget | null> {
    const db = options.db ?? this.dataSource.manager
    const lock = options.lock ? ' FOR UPDATE' : ''
    const today = options.today ?? localDateOf(this.clock.now())
    const ws = scope.workspaceId
    switch (kind) {
      case 'TASK': {
        if (!UUID_RE.test(key)) return null
        if (lock) {
          // Samt Elternaufgabe und diese zuerst: «erledigt» sperrt sie auch.
          await lockTaskWithParent(db, key)
        }
        const rows = await db.query<TaskRow[]>(
          `${TASK_SELECT}
            WHERE t.id = $1 AND t.workspace_id = $2 AND t.deleted_at IS NULL`,
          [key, ws],
        )
        const row = rows[0]
        if (!row) return null
        if (!options.includeClosed && (row.category === 'DONE' || row.category === 'CANCELLED')) {
          return null
        }
        return { input: taskInput(row, today), rowId: row.id }
      }
      case 'ITEM': {
        if (!UUID_RE.test(key)) return null
        const rows = await db.query<ItemRow[]>(
          `${ITEM_SELECT}
            WHERE pi.id = $1 AND pi.workspace_id = $2 AND pi.deleted_at IS NULL${lock ? ' FOR UPDATE OF pi' : ''}`,
          [key, ws],
        )
        const row = rows[0]
        if (!row) return null
        if (!options.includeClosed && row.acquired_at !== null) return null
        return { input: itemInput(row), rowId: row.id }
      }
      case 'SHIPMENT': {
        if (!UUID_RE.test(key)) return null
        const rows = await db.query<ShipmentRow[]>(
          `${SHIPMENT_SELECT}
            WHERE sh.id = $1 AND sh.workspace_id = $2 AND sh.deleted_at IS NULL${lock ? ' FOR UPDATE OF sh' : ''}`,
          [key, ws],
        )
        const row = rows[0]
        if (!row) return null
        if (!options.includeClosed && row.done_at !== null) return null
        return { input: shipmentInput(row, today), rowId: row.id }
      }
      case 'EVENT': {
        let rowId: string | null = null
        if (UUID_RE.test(key)) {
          const rows = await db.query<Array<{ id: string }>>(
            `SELECT id FROM events
              WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL${lock}`,
            [key, ws],
          )
          if (!rows[0]) return null
          rowId = key
        } else {
          const parsed = parseInstanceKey(key)
          if (!parsed) return null
          const series = await db.query<Array<{ id: string }>>(
            `SELECT id FROM recurrence_series WHERE id = $1 AND workspace_id = $2`,
            [parsed.seriesId, ws],
          )
          if (!series[0]) return null
        }
        const event = await this.events.get(ctx, key).catch(() => null)
        if (!event) return null
        return { input: eventInput(event, today), rowId: rowId ?? event.entityId }
      }
    }
  }

  /**
   * Liegt die Zeile im Papierkorb (für «schon gelöscht» beim Übernehmen
   * bzw. «schon zurück» beim Rückgängig)? Nur Zeilen, nur im Mandanten.
   */
  async inTrash(
    db: Pick<EntityManager, 'query'>,
    workspaceId: string,
    kind: DictationEntityKind,
    id: string,
  ): Promise<boolean> {
    if (!UUID_RE.test(id)) return false
    const table = TABLE_OF[kind]
    const rows = await db.query<Array<{ id: string }>>(
      `SELECT id FROM ${table} WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NOT NULL`,
      [id, workspaceId],
    )
    return rows.length > 0
  }

  /** `POST /capture/dictation/targets`: VIEWER → 403; kein Tageslimit, ohne Schlüssel möglich. */
  async recheck(
    ctx: AuthContext,
    request: DictationTargetsRequest,
  ): Promise<DictationTargetsResponse> {
    const scope = await this.scopes.forUser(ctx)
    scope.assertCanWrite(scope.workspaceId)
    const today = localDateOf(this.clock.now())
    const todayStart = startOfLocalDay(today).toISOString()

    const searches: TargetSearch[] = request.entries.map((entry) => ({
      targetKind: entry.targetKind,
      query: entry.query,
      op: entry.op,
      ready: entry.ready,
    }))
    const pool = await this.candidates(scope, searches, today)

    const results: DictationTargetsResponse['results'] = []
    for (const entry of request.entries) {
      const ranked = rankTargets(
        {
          query: entry.query,
          targetKind: entry.targetKind,
          op: entry.op,
          ready: entry.ready,
          todayStart,
        },
        pool,
      )
      if (entry.targetId === null) {
        results.push({ entryId: entry.entryId, ...ranked, targetGone: false })
        continue
      }
      // Gewählt bleibt gewählt, auch nach Umbenennen: direkt laden.
      const kind = entry.targetKind ?? (await this.kindOf(scope, entry.targetId))
      const chosen = kind ? await this.load(ctx, scope, kind, entry.targetId, { today }) : null
      if (chosen === null) {
        results.push({
          entryId: entry.entryId,
          candidates: ranked.candidates,
          targetState: ranked.candidates.length > 0 ? 'AMBIGUOUS' : 'NONE',
          targetId: null,
          targetGone: true,
        })
        continue
      }
      const first = {
        entityKind: chosen.input.entityKind,
        entityId: chosen.input.entityId,
        label: chosen.input.seriesId
          ? `${chosen.input.label} (Serie, nur dieser Termin)`
          : chosen.input.label,
        score: ranked.candidates.find((c) => c.entityId === entry.targetId)?.score ?? 1,
        before: chosen.input.snapshot,
      }
      const rest = ranked.candidates.filter((c) => c.entityId !== entry.targetId).slice(0, 4)
      results.push({
        entryId: entry.entryId,
        candidates: [first, ...rest],
        targetState: rest.length > 0 ? 'AMBIGUOUS' : 'FOUND',
        targetId: entry.targetId,
        targetGone: false,
      })
    }
    return { results }
  }

  /** Die Art einer Kennung, wenn die Karte sie nicht kennt (über alle Arten gesucht). */
  private async kindOf(scope: Scope, id: string): Promise<DictationEntityKind | null> {
    if (!UUID_RE.test(id)) return parseInstanceKey(id) ? 'EVENT' : null
    const rows = await this.dataSource.query<Array<{ kind: DictationEntityKind }>>(
      `SELECT 'TASK' AS kind FROM tasks WHERE id = $1 AND workspace_id = $2
       UNION ALL SELECT 'EVENT' FROM events WHERE id = $1 AND workspace_id = $2
       UNION ALL SELECT 'ITEM' FROM procurement_items WHERE id = $1 AND workspace_id = $2
       UNION ALL SELECT 'SHIPMENT' FROM shipments WHERE id = $1 AND workspace_id = $2
       LIMIT 1`,
      [id, scope.workspaceId],
    )
    return rows[0]?.kind ?? null
  }
}

const TABLE_OF: Record<DictationEntityKind, string> = {
  TASK: 'tasks',
  EVENT: 'events',
  ITEM: 'procurement_items',
  SHIPMENT: 'shipments',
}
