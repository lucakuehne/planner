import {
  DICTATION_FLAG_TEXTS,
  type DictationCommittableDraft,
  type DictationEventDraft,
  type DictationFlagField,
  type DictationItemDraft,
  type DictationShipmentDraft,
  type DictationShopRef,
  type DictationTaskDraft,
} from '../contracts/dictation.js'
import type { CreateEventRequest } from '../contracts/events.js'
import {
  createShipmentSchema,
  type CreateProcurementItemRequest,
  type CreateShipmentRequest,
} from '../contracts/procurement.js'
import type { CreateTaskRequest } from '../contracts/tasks.js'
import { validateEventTiming } from '../events/occupancy.js'
import { validateTaskDates } from '../tasks/dates.js'
import { foldGerman } from '../text/fold.js'
import { endOfLocalDayExclusive, startOfLocalDay, type PlainDate } from '../time/timezone.js'
import { resolveWallClock } from '../time/wall-clock.js'
import { isRedFlag } from './flags.js'
import { validateDraft } from './recheck.js'
import { cleanStepLines, stepKey, stepLinesOf } from './steps.js'

/**
 * Vom Entwurf zum Create-Request (`docs/spec-diktat.md`, 3.4.8). Wanduhrzeit
 * → Zeitpunkt nur über `resolveWallClock`, Tagesgrenzen nur über
 * `startOfLocalDay`. Der Request trägt nur, was der Entwurf kennt: nie
 * `afterCompletion`, `recurrence`, `pendingConfirmationId`, `parentTaskId`
 * oder Sendungs-`items`.
 */

/**
 * Ein Ort im Request: bestehend oder neu (legt der Server beim Übernehmen an;
 * `online`, wenn die KI ihn als Online-Ort erkannt hat).
 */
export type DictationShopInput = { shopId: string } | { newShop: string; online?: boolean }

export interface DictationStepInput {
  title: string
  afterPrevious: boolean
  waitMinutesAfterPrevious: number | null
  /** Der Schritt ist ein Einkaufsgang an diesen Ort. */
  shop?: DictationShopInput
}

export type DictationCreateRequest =
  | {
      kind: 'TASK'
      /** `places` statt `placeIds`: neue Orte legt erst der Server an (Paket D1). */
      request: Omit<CreateTaskRequest, 'placeIds'> & {
        places?: DictationShopInput[]
        /** Schritte in Reihenfolge; der Server legt sie mit an. */
        steps?: DictationStepInput[]
        /** Stattdessen die Schritte dieser Vorlage. */
        templateId?: string
      }
    }
  | { kind: 'EVENT'; request: CreateEventRequest }
  | {
      kind: 'ITEM'
      request: Omit<CreateProcurementItemRequest, 'shops'> & { shops?: DictationShopInput[] }
    }
  | {
      kind: 'SHIPMENT'
      request: Omit<CreateShipmentRequest, 'shopId' | 'pickupShopId'> & {
        shopId?: DictationShopInput | null
        pickupShopId?: DictationShopInput | null
      }
    }

export type DictationRequestResult =
  | { ok: true; value: DictationCreateRequest }
  | { ok: false; issues: Array<{ path: string; message: string }> }

type Issue = { path: string; message: string }

/** Wie `nameSchema` im Vertrag der Artikel. */
const ITEM_NAME_MAX = 200

function shopInput(ref: DictationShopRef | null): DictationShopInput | null {
  if (ref === null || ref.kind === 'AMBIGUOUS') return null
  if (ref.kind === 'MATCH') return { shopId: ref.shopId }
  return ref.online ? { newShop: ref.newShop, online: true } : { newShop: ref.newShop }
}

/** Orte ohne Doppel: gleiche Id bzw. gleicher Name (ohne Gross/Klein, ä = ae). */
function shopInputs(refs: readonly DictationShopRef[]): DictationShopInput[] {
  const out: DictationShopInput[] = []
  const seen = new Set<string>()
  for (const ref of refs) {
    const input = shopInput(ref)
    if (input === null) continue
    const key = 'shopId' in input ? `id:${input.shopId}` : `new:${foldGerman(input.newShop.trim())}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(input)
  }
  return out
}

function wallClock(date: PlainDate, time: string): Date {
  return resolveWallClock({
    year: Number(date.slice(0, 4)),
    month: Number(date.slice(5, 7)),
    day: Number(date.slice(8, 10)),
    hour: Number(time.slice(0, 2)),
    minute: Number(time.slice(3, 5)),
    second: 0,
  })
}

const TASK_DATE_PATHS: Record<string, DictationFlagField> = {
  earliestStartAt: 'fromDate',
  latestStartAt: 'fromDate',
  latestEndAt: 'dueDate',
  estimatedDurationMinutes: 'estimatedMinutes',
}

function taskRequest(draft: DictationTaskDraft): DictationRequestResult {
  const from = draft.fromDate === null ? null : startOfLocalDay(draft.fromDate)
  const due = draft.dueDate === null ? null : startOfLocalDay(draft.dueDate)
  // Geprüft wird in der Speicherform des Servers (Frist exklusiv).
  const violations = validateTaskDates({
    earliestStartAt: from,
    latestStartAt: null,
    latestEndAt: draft.dueDate === null ? null : endOfLocalDayExclusive(draft.dueDate),
    estimatedDurationMinutes: draft.estimatedMinutes,
  })
  if (violations.length > 0) {
    return {
      ok: false,
      issues: violations.map((v) => ({
        path: TASK_DATE_PATHS[v.field] ?? v.field,
        message: v.message,
      })),
    }
  }
  const places = shopInputs(draft.places)
  const errands = new Map(draft.errands.map(({ title, shop }) => [stepKey(title), shopInput(shop)]))
  const steps = cleanStepLines(stepLinesOf(draft)).lines.map(
    ({ title, after }): DictationStepInput => {
      const shop = errands.get(stepKey(title))
      return {
        title,
        afterPrevious: after !== null,
        waitMinutesAfterPrevious: after || null,
        ...(shop ? { shop } : {}),
      }
    },
  )
  return {
    ok: true,
    value: {
      kind: 'TASK',
      request: {
        // Mögliche Orte (Paket D1); nur Schritte werden Gänge, nie die Aufgabe selbst.
        ...(places.length > 0 ? { places } : {}),
        ...(steps.length > 0 ? { steps } : {}),
        ...(steps.length === 0 && draft.template?.use ? { templateId: draft.template.id } : {}),
        title: draft.title.trim(),
        descriptionMd: draft.description,
        // Nicht schon exklusiv: `normalizeTaskDate` macht auf dem Server den Folgetag daraus.
        earliestStartAt: from?.toISOString() ?? null,
        latestEndAt: due?.toISOString() ?? null,
        estimatedDurationMinutes: draft.estimatedMinutes,
        tagIds: draft.tagIds,
      },
    },
  }
}

function eventRequest(draft: DictationEventDraft): DictationRequestResult {
  const date = draft.date as PlainDate
  const endDate = draft.endDate ?? date
  const timing = draft.allDay
    ? { isAllDay: true, startDate: date, endDate, startsAt: null, endsAt: null }
    : {
        isAllDay: false,
        startDate: null,
        endDate: null,
        startsAt: wallClock(date, draft.startTime as string).toISOString(),
        endsAt: wallClock(endDate, draft.endTime as string).toISOString(),
      }
  const problems = validateEventTiming({
    ...timing,
    startsAt: timing.startsAt === null ? null : new Date(timing.startsAt),
    endsAt: timing.endsAt === null ? null : new Date(timing.endsAt),
    travelBeforeMinutes: 0,
    travelAfterMinutes: 0,
  })
  if (problems.length > 0) {
    const path = draft.allDay ? 'endDate' : 'endTime'
    return { ok: false, issues: problems.map((message) => ({ path, message })) }
  }
  return {
    ok: true,
    value: {
      kind: 'EVENT',
      request: {
        title: draft.title.trim(),
        descriptionMd: draft.description,
        location: draft.location,
        // Ein Ort aus der Liste; der Server setzt `location` auf seinen Namen.
        ...(draft.location !== null && draft.placeId !== null ? { placeId: draft.placeId } : {}),
        ...timing,
        travelBeforeMinutes: 0,
        travelAfterMinutes: 0,
        busy: draft.busy,
        tagIds: draft.tagIds,
      },
    },
  }
}

function itemRequest(draft: DictationItemDraft): DictationRequestResult {
  const name = draft.title.trim()
  if (name.length > ITEM_NAME_MAX) {
    return {
      ok: false,
      issues: [
        { path: 'title', message: `Der Name darf höchstens ${ITEM_NAME_MAX} Zeichen haben.` },
      ],
    }
  }
  const shops = shopInputs(draft.shops)
  return {
    ok: true,
    value: {
      kind: 'ITEM',
      request: {
        name,
        quantity: draft.quantity,
        note: draft.note,
        neededBy: draft.neededBy,
        ...(shops.length > 0 ? { shops } : {}),
      },
    },
  }
}

const SHIPMENT_PATHS: Record<string, DictationFlagField> = {
  direction: 'shipmentType',
  outKind: 'shipmentType',
  readyAt: 'shipmentType',
  replaceNeeded: 'shipmentType',
  shopId: 'merchant',
  pickupShopId: 'pickupPlace',
}

function shipmentRequest(draft: DictationShipmentDraft, dictatedAt: Date): DictationRequestResult {
  const type = draft.shipmentType
  if (type === null) {
    return {
      ok: false,
      issues: [{ path: 'shipmentType', message: DICTATION_FLAG_TEXTS.SHIPMENT_TYPE_MISSING }],
    }
  }
  const incoming = type === 'EXPECTED' || type === 'READY'
  const title = draft.title.trim()
  const shopId = shopInput(draft.merchant)
  const pickupShopId = shopInput(draft.pickupPlace)
  const request = {
    direction: incoming ? ('IN' as const) : ('OUT' as const),
    outKind: incoming ? null : type,
    ...(title !== '' ? { title } : {}),
    shopId,
    pickupShopId,
    ...(incoming
      ? {
          expectedOn: draft.expectedOn,
          pickupUntil: draft.pickupUntil,
          ...(type === 'READY' ? { readyAt: dictatedAt.toISOString() } : {}),
        }
      : { sendBy: draft.sendBy }),
    tracking: draft.tracking,
    note: draft.note,
    planTask: draft.planTask,
  }
  // Die Richtungsregeln (und ihre Meldungen) von `createShipmentSchema`, mit
  // Platzhaltern für Läden, die erst der Server auflöst.
  const check = createShipmentSchema.safeParse({
    ...request,
    shopId: shopId === null ? null : 'laden',
    pickupShopId: pickupShopId === null ? null : 'laden',
  })
  if (!check.success) {
    return {
      ok: false,
      issues: check.error.issues.map((issue) => {
        const head = String(issue.path[0] ?? '')
        return { path: SHIPMENT_PATHS[head] ?? (head || 'card'), message: issue.message }
      }),
    }
  }
  return { ok: true, value: { kind: 'SHIPMENT', request } }
}

export function draftToCreateRequest(
  draft: DictationCommittableDraft,
  options: { dictatedAt: Date },
): DictationRequestResult {
  // Rote Marken frisch rechnen; jede rote Marke hält den Eintrag zurück.
  const checked = validateDraft(draft) as DictationCommittableDraft
  const issues: Issue[] = checked.flags
    .filter(isRedFlag)
    .map((flag) => ({ path: flag.field, message: DICTATION_FLAG_TEXTS[flag.code] }))
  if (issues.length > 0) return { ok: false, issues }

  switch (checked.kind) {
    case 'TASK':
      return taskRequest(checked)
    case 'EVENT':
      return eventRequest(checked)
    case 'ITEM':
      return itemRequest(checked)
    case 'SHIPMENT':
      return shipmentRequest(checked, options.dictatedAt)
  }
}
