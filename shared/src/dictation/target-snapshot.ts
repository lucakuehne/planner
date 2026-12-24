import {
  DICTATION_SNAPSHOT_STEPS,
  DICTATION_STEP_TITLE_MAX,
  type DictationShipmentKind,
  type DictationTargetSnapshot,
} from '../contracts/dictation.js'
import type { EventStatus, StatusCategory } from '../constants.js'
import { deadlineDayStart } from '../tasks/dates.js'
import { localDateOf, type PlainDate } from '../time/timezone.js'
import { wallClockOf } from '../time/wall-clock.js'

/**
 * Schnappschuss «vorher» eines bestehenden Eintrags (`docs/spec-diktat-aendern.md`, 7.2).
 *
 * Reine Funktionen aus schmalen Eingaben, damit die Suche, die Neuprüfung und
 * das Übernehmen auf dem Server genau dieselben Werte vergleichen. Alles als
 * Wanduhrzeit (Zürich) und reine Kalenderdaten, wie die Entwürfe.
 */

export type TaskSnapshot = Extract<DictationTargetSnapshot, { kind: 'TASK' }>
export type EventSnapshot = Extract<DictationTargetSnapshot, { kind: 'EVENT' }>
export type ItemSnapshot = Extract<DictationTargetSnapshot, { kind: 'ITEM' }>
export type ShipmentSnapshot = Extract<DictationTargetSnapshot, { kind: 'SHIPMENT' }>

const pad2 = (n: number) => String(n).padStart(2, '0')

/** `HH:MM` eines Zeitpunkts in Zürich. */
export function clockOf(instant: Date): string {
  const wall = wallClockOf(instant)
  return `${pad2(wall.hour)}:${pad2(wall.minute)}`
}

export function taskSnapshot(row: {
  title: string
  earliestStartAt: Date | null
  /** Die gespeicherte, exklusive Grenze (Folgetag 00:00). */
  latestEndAt: Date | null
  estimatedMinutes: number | null
  statusCategory: StatusCategory
  /** Mögliche Orte (auch im Papierkorb); die Reihenfolge rechnet der Schnappschuss. */
  places?: ReadonlyArray<{ shopId: string; name: string }>
  /** Gang-Ort gesetzt (Einkaufsgang). */
  errand?: boolean
  /** Titel der offenen Unteraufgaben (bei einer Unteraufgabe: die der Elternaufgabe). */
  openSteps?: readonly string[]
  parent?: { id: string; title: string } | null
}): TaskSnapshot {
  const due = deadlineDayStart(row.latestEndAt)
  return {
    kind: 'TASK',
    title: row.title,
    fromDate: row.earliestStartAt ? localDateOf(row.earliestStartAt) : null,
    dueDate: due ? localDateOf(due) : null,
    estimatedMinutes: row.estimatedMinutes,
    statusCategory: row.statusCategory,
    places: [...(row.places ?? [])]
      .slice(0, 20)
      .map(({ shopId, name }) => ({ shopId, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de-CH') || a.shopId.localeCompare(b.shopId)),
    errand: row.errand ?? false,
    openSteps: (row.openSteps ?? [])
      .slice(0, DICTATION_SNAPSHOT_STEPS)
      .map((title) => title.slice(0, DICTATION_STEP_TITLE_MAX)),
    parent: row.parent ?? null,
  }
}

export function eventSnapshot(event: {
  title: string
  isAllDay: boolean
  startDate: PlainDate | null
  endDate: PlainDate | null
  startsAt: Date
  endsAt: Date
  location: string | null
  /** Der verknüpfte Ort (Paket D1). */
  placeId?: string | null
  status: EventStatus
  seriesId: string | null
  deliveryWindow: boolean
}): EventSnapshot {
  const common = {
    kind: 'EVENT' as const,
    title: event.title,
    location: event.location,
    placeId: event.placeId ?? null,
    status: event.status,
    seriesId: event.seriesId,
    deliveryWindow: event.deliveryWindow,
  }
  if (event.isAllDay && event.startDate) {
    const end = event.endDate && event.endDate > event.startDate ? event.endDate : null
    return {
      ...common,
      allDay: true,
      date: event.startDate,
      endDate: end,
      startTime: null,
      endTime: null,
    }
  }
  const date = localDateOf(event.startsAt)
  const endDay = localDateOf(event.endsAt)
  return {
    ...common,
    allDay: false,
    date,
    endDate: endDay !== date ? endDay : null,
    startTime: clockOf(event.startsAt),
    endTime: clockOf(event.endsAt),
  }
}

export function itemSnapshot(row: {
  name: string
  quantity: string | null
  neededBy: PlainDate | null
  shops: ReadonlyArray<{ shopId: string; name: string }>
  acquired: boolean
}): ItemSnapshot {
  return {
    kind: 'ITEM',
    title: row.name,
    quantity: row.quantity,
    neededBy: row.neededBy,
    shops: row.shops.slice(0, 20).map(({ shopId, name }) => ({ shopId, name })),
    acquired: row.acquired,
  }
}

/** Die Art einer bestehenden Sendung, wie beim Anlegen gewählt. */
export function shipmentKindOf(row: {
  direction: 'IN' | 'OUT'
  outKind: string | null
  readyAt: Date | string | null
}): DictationShipmentKind {
  if (row.direction === 'IN') return row.readyAt ? 'READY' : 'EXPECTED'
  return row.outKind === 'RETURN' ? 'RETURN' : 'SEND'
}

export function shipmentSnapshot(row: {
  title: string
  direction: 'IN' | 'OUT'
  outKind: string | null
  readyAt: Date | string | null
  done: boolean
  expectedOn: PlainDate | null
  pickupUntil: PlainDate | null
  sendBy: PlainDate | null
  tracking: string | null
  merchant: { shopId: string; name: string } | null
  pickupPlace: { shopId: string; name: string } | null
}): ShipmentSnapshot {
  return {
    kind: 'SHIPMENT',
    title: row.title,
    shipmentType: shipmentKindOf(row),
    done: row.done,
    expectedOn: row.expectedOn,
    pickupUntil: row.pickupUntil,
    sendBy: row.sendBy,
    tracking: row.tracking,
    merchant: row.merchant,
    pickupPlace: row.pickupPlace,
  }
}
