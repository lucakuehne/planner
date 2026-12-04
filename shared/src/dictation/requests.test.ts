import { describe, expect, it } from 'vitest'
import type {
  DictationCommittableDraft,
  DictationEventDraft,
  DictationItemDraft,
  DictationShipmentDraft,
  DictationTaskDraft,
} from '../contracts/dictation.js'
import { createEventSchema } from '../contracts/events.js'
import { createTaskSchema } from '../contracts/tasks.js'
import { normalizeTaskDate } from '../tasks/dates.js'
import { context, modelEntry, said } from './__fixtures__/entwurf.js'
import { draftFromModelEntry } from './draft-from-model.js'
import { draftToCreateRequest, type DictationCreateRequest } from './requests.js'

const dictatedAt = new Date('2026-12-02T08:15:00.000Z')
const base = { fragment: 'x', flags: [], hints: [], duplicate: null }

function task(extra: Partial<DictationTaskDraft> = {}): DictationTaskDraft {
  return {
    kind: 'TASK',
    title: 'Steuererklärung abschicken',
    ...base,
    description: null,
    fromDate: null,
    dueDate: '2026-12-04',
    estimatedMinutes: null,
    priority: 'NONE',
    tagIds: [],
    ...extra,
  }
}
function event(extra: Partial<DictationEventDraft> = {}): DictationEventDraft {
  return {
    kind: 'EVENT',
    title: 'Zahnarzt',
    ...base,
    allDay: false,
    date: '2026-12-03',
    endDate: null,
    startTime: '14:30',
    endTime: '15:30',
    location: 'Bern',
    description: null,
    busy: true,
    tagIds: ['tag-familie'],
    ...extra,
  }
}
function item(extra: Partial<DictationItemDraft> = {}): DictationItemDraft {
  return {
    kind: 'ITEM',
    title: 'Milch',
    ...base,
    quantity: '2 l',
    note: null,
    neededBy: null,
    shops: [],
    relist: false,
    ...extra,
  }
}
function shipment(extra: Partial<DictationShipmentDraft> = {}): DictationShipmentDraft {
  return {
    kind: 'SHIPMENT',
    title: 'Mantel',
    ...base,
    shipmentType: 'READY',
    merchant: null,
    pickupPlace: null,
    expectedOn: null,
    pickupUntil: '2026-12-05',
    sendBy: null,
    tracking: null,
    note: null,
    planTask: true,
    ...extra,
  }
}

function ok(draft: DictationCommittableDraft): DictationCreateRequest {
  const result = draftToCreateRequest(draft, { dictatedAt })
  if (!result.ok) throw new Error(JSON.stringify(result.issues))
  return result.value
}
function issues(draft: DictationCommittableDraft) {
  const result = draftToCreateRequest(draft, { dictatedAt })
  return result.ok ? [] : result.issues
}
const requestOf = (draft: DictationCommittableDraft) =>
  ok(draft).request as unknown as Record<string, unknown>

describe('Aufgabe', () => {
  it('Frist als Beginn des Tages, nicht schon exklusiv; der Server macht den Folgetag daraus', () => {
    const request = requestOf(task())
    expect(request).toEqual({
      title: 'Steuererklärung abschicken',
      descriptionMd: null,
      priority: 'NONE',
      earliestStartAt: null,
      latestEndAt: '2026-12-03T23:00:00.000Z',
      estimatedDurationMinutes: null,
      tagIds: [],
    })
    expect(
      normalizeTaskDate(new Date(request.latestEndAt as string), 'exclusive-end').toISOString(),
    ).toBe('2026-12-04T23:00:00.000Z')
    expect(createTaskSchema.safeParse(request).success).toBe(true)
  })

  it('«am» ergibt beide Felder am selben Tag', () => {
    const draft = draftFromModelEntry(
      modelEntry({
        kind: 'TASK',
        title: 'Altpapier',
        onDate: said('2026-12-07', 'WEEKDAY', { weekday: 1 }),
      }),
      context(),
    ) as DictationTaskDraft
    const request = requestOf(draft)
    expect(request.earliestStartAt).toBe('2026-12-06T23:00:00.000Z')
    expect(request.latestEndAt).toBe(request.earliestStartAt)
  })

  it('Beschreibung, Priorität, Dauer und Tags', () => {
    expect(
      requestOf(
        task({ description: 'um 07:00', priority: 'URGENT', estimatedMinutes: 30, tagIds: ['t'] }),
      ),
    ).toMatchObject({
      descriptionMd: 'um 07:00',
      priority: 'URGENT',
      estimatedDurationMinutes: 30,
      tagIds: ['t'],
    })
  })

  it('«ab» nach «bis» wird abgelehnt', () => {
    expect(issues(task({ fromDate: '2026-12-05' }))).toEqual([
      { path: 'fromDate', message: '«ab» liegt nach «bis»' },
    ])
  })
})

describe('Termin', () => {
  it('mit Uhrzeit: Wanduhrzeit in Zürich, ohne Kalenderdaten, Reisezeiten 0', () => {
    const request = requestOf(event())
    expect(request).toEqual({
      title: 'Zahnarzt',
      descriptionMd: null,
      location: 'Bern',
      isAllDay: false,
      startDate: null,
      endDate: null,
      startsAt: '2026-12-03T13:30:00.000Z',
      endsAt: '2026-12-03T14:30:00.000Z',
      travelBeforeMinutes: 0,
      travelAfterMinutes: 0,
      busy: true,
      tagIds: ['tag-familie'],
    })
    expect(createEventSchema.safeParse(request).success).toBe(true)
  })

  it('über Mitternacht: Ende am Enddatum', () => {
    const request = requestOf(
      event({ startTime: '22:00', endTime: '01:00', endDate: '2026-12-04' }),
    )
    expect(request).toMatchObject({
      startsAt: '2026-12-03T21:00:00.000Z',
      endsAt: '2026-12-04T00:00:00.000Z',
    })
  })

  it('ganztägig: Kalenderdaten, Ende wie Beginn, wenn nicht gesagt', () => {
    expect(
      requestOf(event({ allDay: true, startTime: null, endTime: null, busy: false })),
    ).toMatchObject({
      isAllDay: true,
      startDate: '2026-12-03',
      endDate: '2026-12-03',
      startsAt: null,
      endsAt: null,
      busy: false,
    })
    expect(
      requestOf(event({ allDay: true, startTime: null, endTime: null, endDate: '2026-12-05' })),
    ).toMatchObject({ endDate: '2026-12-05' })
  })

  it('Frühling: 02:30 am So 28.03.2027 gibt es nicht und wird 03:30', () => {
    const request = requestOf(event({ date: '2027-03-28', startTime: '02:30', endTime: '04:00' }))
    expect(request.startsAt).toBe('2027-03-28T01:30:00.000Z')
    expect(request.endsAt).toBe('2027-03-28T02:00:00.000Z')
  })

  it('Herbst: 02:30 am So 31.10.2027 gibt es zweimal, es gilt das erste Vorkommen', () => {
    const request = requestOf(event({ date: '2027-10-31', startTime: '02:30', endTime: '03:30' }))
    expect(request.startsAt).toBe('2027-10-31T00:30:00.000Z')
    expect(request.endsAt).toBe('2027-10-31T02:30:00.000Z')
  })

  it('rote Karten werden abgelehnt, mit Pfad', () => {
    expect(issues(event({ endTime: null }))).toEqual([{ path: 'endTime', message: 'Ende fehlt' }])
    expect(issues(event({ date: null }))).toEqual([{ path: 'date', message: 'Datum fehlt' }])
  })
})

describe('Besorgen', () => {
  it('ohne Laden fehlt `shops` (ein wieder aufgelisteter Artikel behält seine Läden)', () => {
    const request = requestOf(item())
    expect(request).toEqual({ name: 'Milch', quantity: '2 l', note: null, neededBy: null })
    expect('shops' in request).toBe(false)
  })

  it('bestehende und neue Läden; Doppelte fallen weg', () => {
    expect(
      requestOf(
        item({
          shops: [
            { kind: 'MATCH', shopId: 'shop-coop' },
            { kind: 'NEW', newShop: 'Landi' },
            { kind: 'MATCH', shopId: 'shop-coop' },
            { kind: 'NEW', newShop: 'landi' },
          ],
        }),
      ).shops,
    ).toEqual([{ shopId: 'shop-coop' }, { newShop: 'Landi' }])
  })

  it('mehrdeutiger Laden wird abgelehnt', () => {
    expect(
      issues(item({ shops: [{ kind: 'AMBIGUOUS', query: 'Co', shopIds: ['a', 'b'] }] })),
    ).toEqual([{ path: 'shops', message: 'Laden wählen' }])
  })

  it('zu langer Name wird abgelehnt', () => {
    expect(issues(item({ title: 'x'.repeat(201) }))[0]?.path).toBe('title')
  })
})

describe('Sendung', () => {
  it('«liegt bereit»: eingehend, readyAt = Diktat-Zeitpunkt, Läden als Platzhalter', () => {
    const request = requestOf(
      shipment({
        merchant: { kind: 'NEW', newShop: 'Brack' },
        pickupPlace: { kind: 'MATCH', shopId: 'shop-post-bahnhof' },
        tracking: '99 00 12',
      }),
    )
    expect(request).toEqual({
      direction: 'IN',
      outKind: null,
      title: 'Mantel',
      shopId: { newShop: 'Brack' },
      pickupShopId: { shopId: 'shop-post-bahnhof' },
      expectedOn: null,
      pickupUntil: '2026-12-05',
      readyAt: '2026-12-02T08:15:00.000Z',
      tracking: '99 00 12',
      note: null,
      planTask: true,
    })
  })

  it('erwartet: kein readyAt', () => {
    const request = requestOf(
      shipment({
        shipmentType: 'EXPECTED',
        pickupUntil: null,
        expectedOn: '2026-12-04',
        planTask: false,
      }),
    )
    expect(request).toMatchObject({ direction: 'IN', expectedOn: '2026-12-04' })
    expect('readyAt' in request).toBe(false)
  })

  it('Rücksendung und Versand: ausgehend mit Art und Frist', () => {
    expect(
      requestOf(
        shipment({
          shipmentType: 'RETURN',
          pickupUntil: null,
          sendBy: '2026-12-11',
          pickupPlace: { kind: 'NEW', newShop: 'Post' },
        }),
      ),
    ).toEqual({
      direction: 'OUT',
      outKind: 'RETURN',
      title: 'Mantel',
      shopId: null,
      pickupShopId: { newShop: 'Post' },
      sendBy: '2026-12-11',
      tracking: null,
      note: null,
      planTask: true,
    })
    expect(requestOf(shipment({ shipmentType: 'SEND', pickupUntil: null }))).toMatchObject({
      direction: 'OUT',
      outKind: 'SEND',
    })
  })

  it('leerer Titel fehlt im Request (der Server wählt den Vorgabetitel)', () => {
    expect('title' in requestOf(shipment({ title: '  ' }))).toBe(false)
  })

  it('Richtungsregeln: ein richtungsfremdes Datum wird abgelehnt', () => {
    expect(issues(shipment({ shipmentType: 'SEND' }))).toEqual([
      { path: 'pickupUntil', message: 'passt nicht zur Sendungsart' },
    ])
    expect(issues(shipment({ shipmentType: null }))).toEqual([
      { path: 'shipmentType', message: 'Sendungsart wählen' },
    ])
    expect(
      issues(shipment({ pickupPlace: { kind: 'AMBIGUOUS', query: 'Co', shopIds: ['a', 'b'] } })),
    ).toEqual([{ path: 'pickupPlace', message: 'Laden wählen' }])
  })
})

describe('allgemein', () => {
  it('vergangene Daten werden abgelehnt', () => {
    const past = task({
      dueDate: '2026-12-01',
      flags: [{ field: 'dueDate', level: 'PAST', code: 'PAST', detail: null }],
    })
    expect(issues(past)).toEqual([{ path: 'dueDate', message: 'liegt in der Vergangenheit' }])
  })

  it('gelbe Marken halten nichts zurück', () => {
    const yellow = task({
      flags: [{ field: 'dueDate', level: 'UNSURE', code: 'RECALCULATED', detail: 'KI: Fr 11.12.' }],
    })
    expect(draftToCreateRequest(yellow, { dictatedAt }).ok).toBe(true)
  })

  it('der Request enthält nie Felder, die der Entwurf nicht trägt', () => {
    const forbidden = [
      'afterCompletion',
      'recurrence',
      'pendingConfirmationId',
      'parentTaskId',
      'items',
    ]
    for (const draft of [
      task(),
      event(),
      event({ allDay: true, startTime: null, endTime: null }),
      item({ shops: [{ kind: 'MATCH', shopId: 's' }] }),
      shipment(),
      shipment({ shipmentType: 'SEND', pickupUntil: null, sendBy: '2026-12-11' }),
    ]) {
      const request = requestOf(draft)
      for (const key of forbidden) expect(key in request, `${draft.kind}: ${key}`).toBe(false)
    }
  })
})
