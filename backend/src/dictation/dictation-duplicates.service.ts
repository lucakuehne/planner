import { Inject, Injectable } from '@nestjs/common'
import {
  deadlineDayStart,
  duplicateKey,
  duplicateLabel,
  endOfLocalDayExclusive,
  eventCandidateDays,
  findDuplicate,
  isRelist,
  localDateOf,
  matchTemplate,
  startOfLocalDay,
  trackingKey,
  wallClockOf,
  type DictationDuplicatesRequest,
  type DictationDuplicatesResponse,
  type DictationEntityKind,
  type DictationExistingDuplicate,
  type DuplicateCandidate,
  type DuplicateProbe,
  type EventDto,
  type PlainDate,
} from '@planner/shared'
import { DataSource } from 'typeorm'
import { type AuthContext } from '../auth/auth-context'
import { CalendarService } from '../calendar/calendar.service'
import { AccessScopeService, type Scope } from '../common/access-scope.service'
import { DICTATION_CLOCK, type DictationClock } from './dictation-clock'
import { DictationTemplatesService } from './dictation-templates.service'

/**
 * Duplikat-Kandidaten und `POST /capture/dictation/duplicates`
 * (`docs/spec-diktat.md`, 4.7). Nur lesend, nur im Mandanten, nur die Arten,
 * die die Proben brauchen. Verglichen wird im Code (`duplicateKey`,
 * `trackingKey`), nie in SQL nach Namen. **Nichts davon geht an Claude.**
 */

/** Höchstens so viele Tage pro Abfrage beim Kalender. */
export const EVENT_WINDOW_MAX_DAYS = 31

const DAY_MS = 86_400_000

function plainDayNumber(date: PlainDate): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return Date.UTC(y, m - 1, d) / DAY_MS
}

/**
 * Tage sortieren, entdoppeln und in Läufe von höchstens 31 Tagen teilen
 * (erster bis letzter Tag eines Laufs inklusiv).
 */
export function eventDayWindows(
  days: readonly PlainDate[],
): Array<{ first: PlainDate; last: PlainDate }> {
  const sorted = [...new Set(days)].sort()
  const windows: Array<{ first: PlainDate; last: PlainDate }> = []
  for (const day of sorted) {
    const current = windows[windows.length - 1]
    if (current && plainDayNumber(day) - plainDayNumber(current.first) < EVENT_WINDOW_MAX_DAYS) {
      current.last = day
    } else {
      windows.push({ first: day, last: day })
    }
  }
  return windows
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** «14:30» in Zürcher Zeit. */
function localTimeOf(instant: Date): string {
  const wall = wallClockOf(instant)
  return `${pad2(wall.hour)}:${pad2(wall.minute)}`
}

const toIso = (value: Date | string) =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString()

/** Prüft eine Probe überhaupt etwas? Leerer Schlüssel trifft nie (ausser Sendungsnummer). */
function probeCanMatch(probe: DuplicateProbe): boolean {
  if (probe.kind === 'EVENT' && probe.days.length === 0) return false
  if (probe.key !== '') return true
  return probe.kind === 'SHIPMENT' && !!probe.trackingKey
}

@Injectable()
export class DictationDuplicatesService {
  constructor(
    @Inject(DICTATION_CLOCK) private readonly clock: DictationClock,
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
    private readonly calendar: CalendarService,
    private readonly templates: DictationTemplatesService,
  ) {}

  /**
   * Kandidaten für die gegebenen Proben, nur lesend, nur im Mandanten.
   *
   * `today` bestimmt nur die Kurzbezeichnungen (Jahr bei anderem Jahr); ohne
   * Angabe gilt der Zürcher Tag der Diktat-Uhr.
   */
  async candidates(
    scope: Scope,
    probes: readonly DuplicateProbe[],
    today: PlainDate = localDateOf(this.clock.now()),
  ): Promise<{ candidates: DuplicateCandidate[]; acquiredItemNames: string[] }> {
    const kinds = new Set<DictationEntityKind>(probes.map((probe) => probe.kind))
    const candidates: DuplicateCandidate[] = []
    let acquiredItemNames: string[] = []

    if (kinds.has('TASK')) candidates.push(...(await this.taskCandidates(scope, today)))
    if (kinds.has('EVENT')) {
      const days = probes.filter((probe) => probe.kind === 'EVENT').flatMap((probe) => probe.days)
      candidates.push(...(await this.eventCandidates(scope, days, today)))
    }
    if (kinds.has('ITEM')) {
      candidates.push(...(await this.itemCandidates(scope, today)))
      acquiredItemNames = await this.acquiredItemNames(scope)
    }
    if (kinds.has('SHIPMENT')) candidates.push(...(await this.shipmentCandidates(scope, today)))

    return { candidates, acquiredItemNames }
  }

  /** VIEWER → 403; kein Tageslimit, keine Zeile in `dictation_runs`, ohne Schlüssel möglich. */
  async check(
    ctx: AuthContext,
    request: DictationDuplicatesRequest,
  ): Promise<DictationDuplicatesResponse> {
    const scope = await this.scopes.forUser(ctx)
    scope.assertCanWrite(scope.workspaceId)
    const today = localDateOf(this.clock.now())

    const probes = request.entries.map((entry): DuplicateProbe => ({
      kind: entry.kind,
      key: duplicateKey(entry.title),
      trackingKey: entry.kind === 'SHIPMENT' ? trackingKey(entry.tracking) || null : null,
      days: entry.kind === 'EVENT' ? (entry.days ?? []) : [],
    }))
    const { candidates, acquiredItemNames } = await this.candidates(scope, probes, today)
    const templates = request.entries.some((entry) => entry.kind === 'TASK')
      ? await this.templates.candidates(scope)
      : []

    return {
      results: request.entries.map((entry, index) => {
        const probe = probes[index]!
        const duplicate: DictationExistingDuplicate | null = probeCanMatch(probe)
          ? findDuplicate(probe, candidates)
          : null
        const relist =
          entry.kind === 'ITEM' && duplicate === null && isRelist(entry.title, acquiredItemNames)
        const template = entry.kind === 'TASK' ? matchTemplate(entry.title, templates) : null
        const result = { entryId: entry.entryId, duplicate, relist, template }
        if (entry.kind !== 'TASK' || entry.templateId === undefined) return result
        const kept = templates.find(({ id }) => id === entry.templateId)
        const chosen = kept ? { id: kept.id, name: kept.name, stepCount: kept.stepCount } : null
        return { ...result, chosen }
      }),
    }
  }

  // ── Je Art ────────────────────────────────────────────────────────────────

  /** Offene Aufgaben (nicht erledigt, nicht abgebrochen, nicht im Papierkorb). */
  private async taskCandidates(scope: Scope, today: PlainDate): Promise<DuplicateCandidate[]> {
    const rows = await this.dataSource.query<
      Array<{ id: string; title: string; latest_end_at: Date | null; created_at: Date }>
    >(
      `SELECT t.id, t.title, t.latest_end_at, t.created_at
         FROM tasks t
         JOIN statuses s ON s.id = t.status_id
        WHERE t.workspace_id = $1 AND t.deleted_at IS NULL
          AND s.category NOT IN ('DONE', 'CANCELLED')`,
      [scope.workspaceId],
    )
    return rows.map((row) => {
      const dueStart = deadlineDayStart(row.latest_end_at ? new Date(row.latest_end_at) : null)
      return {
        entityKind: 'TASK',
        entityId: row.id,
        key: duplicateKey(row.title),
        trackingKey: null,
        days: null,
        label: duplicateLabel(
          {
            entityKind: 'TASK',
            title: row.title,
            dueDay: dueStart ? localDateOf(dueStart) : null,
          },
          today,
        ),
        createdAt: toIso(row.created_at),
      }
    })
  }

  /**
   * Termine an den Tagen der Proben, über den Kalender (Serieninstanzen
   * inklusive, gelöschte nicht), in Fenstern von höchstens 31 Tagen. Der
   * Status eines Termins zählt nicht.
   */
  private async eventCandidates(
    scope: Scope,
    days: readonly PlainDate[],
    today: PlainDate,
  ): Promise<DuplicateCandidate[]> {
    const events = new Map<string, EventDto>()
    for (const window of eventDayWindows(days)) {
      const found = await this.calendar.eventsBetween(
        scope,
        startOfLocalDay(window.first),
        endOfLocalDayExclusive(window.last),
      )
      for (const event of found) if (!events.has(event.id)) events.set(event.id, event)
    }
    return [...events.values()].map((event) => {
      const touched = eventCandidateDays(event)
      const startDay = touched[0] ?? localDateOf(new Date(event.startsAt))
      const endDay = touched[touched.length - 1] ?? startDay
      return {
        entityKind: 'EVENT',
        entityId: event.id,
        key: duplicateKey(event.title),
        trackingKey: null,
        days: touched,
        label: duplicateLabel(
          {
            entityKind: 'EVENT',
            title: event.title,
            isAllDay: event.isAllDay,
            startDay,
            endDay,
            startTime: event.isAllDay ? null : localTimeOf(new Date(event.startsAt)),
          },
          today,
        ),
        createdAt: toIso(event.createdAt),
      }
    })
  }

  /** Offene Artikel (noch nicht besorgt, nicht gelöscht). */
  private async itemCandidates(scope: Scope, today: PlainDate): Promise<DuplicateCandidate[]> {
    const rows = await this.dataSource.query<Array<{ id: string; name: string; created_at: Date }>>(
      `SELECT id, name, created_at FROM procurement_items
        WHERE workspace_id = $1 AND acquired_at IS NULL AND deleted_at IS NULL`,
      [scope.workspaceId],
    )
    return rows.map((row) => ({
      entityKind: 'ITEM',
      entityId: row.id,
      key: duplicateKey(row.name),
      trackingKey: null,
      days: null,
      label: duplicateLabel({ entityKind: 'ITEM', title: row.name }, today),
      createdAt: toIso(row.created_at),
    }))
  }

  /**
   * `lower(btrim(name))` besorgter Artikel, ausser solchen in offener
   * Rücksendung: dieselbe Bedingung wie `ItemsService.findAcquiredNamesake`,
   * nur lesend (ohne `FOR UPDATE`).
   */
  private async acquiredItemNames(scope: Scope): Promise<string[]> {
    const rows = await this.dataSource.query<Array<{ name: string }>>(
      `SELECT DISTINCT lower(btrim(pi.name)) AS name FROM procurement_items pi
        WHERE pi.workspace_id = $1 AND pi.deleted_at IS NULL AND pi.acquired_at IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM shipment_items si
              JOIN shipments sh ON sh.id = si.shipment_id
             WHERE si.item_id = pi.id AND sh.deleted_at IS NULL AND sh.done_at IS NULL
               AND sh.direction = 'OUT' AND sh.out_kind = 'RETURN')`,
      [scope.workspaceId],
    )
    return rows.map((row) => row.name)
  }

  /** Offene Sendungen (nicht erledigt, nicht gelöscht). */
  private async shipmentCandidates(scope: Scope, today: PlainDate): Promise<DuplicateCandidate[]> {
    const rows = await this.dataSource.query<
      Array<{ id: string; title: string; tracking: string | null; created_at: Date }>
    >(
      `SELECT id, title, tracking, created_at FROM shipments
        WHERE workspace_id = $1 AND done_at IS NULL AND deleted_at IS NULL`,
      [scope.workspaceId],
    )
    return rows.map((row) => ({
      entityKind: 'SHIPMENT',
      entityId: row.id,
      key: duplicateKey(row.title),
      trackingKey: trackingKey(row.tracking) || null,
      days: null,
      label: duplicateLabel({ entityKind: 'SHIPMENT', title: row.title }, today),
      createdAt: toIso(row.created_at),
    }))
  }
}
