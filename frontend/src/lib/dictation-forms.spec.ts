import type {
  DictationEventDraft,
  DictationFlag,
  DictationHint,
  DictationItemDraft,
  DictationShipmentDraft,
  DictationShopRef,
  DictationTaskDraft,
} from '@planner/shared'
import { describe, expect, it } from 'vitest'
import {
  ambiguousShopOf,
  changeShipmentFormType,
  draftShopValueForName,
  eventDraftToForm,
  eventFormToDraft,
  eventNextDayHint,
  itemDraftToForm,
  itemFormToDraft,
  newShopNameOf,
  selectValueToShopRef,
  shipmentDraftToForm,
  shipmentForeignDates,
  shipmentFormToDraft,
  shipmentVisibleFields,
  shopRefToSelectValue,
  draftOtherPlaces,
  taskDraftToForm,
  taskFormToDraft,
  type DraftFormResult,
} from './dictation-forms'

/**
 * Die Details-Dialoge im Entwurfsmodus (`docs/spec-diktat.md`, 5.7 und 7.5):
 * Hin- und Rückweg je Art ohne Verlust, leeres Ende bleibt leer, Ende vor
 * Beginn heisst Folgetag, `new:`-Werte ↔ `NEW`-Bezug, und was die Karte
 * selbst rechnet (`fragment`, `flags`, `hints`, `duplicate`), bleibt.
 *
 * Alle Entwürfe sind erfunden; «heute» spielt hier keine Rolle (die Dialoge
 * rechnen nichts gegen das Datum).
 */

const COOP = '11111111-1111-4111-8111-111111111111'
const MIGROS = '22222222-2222-4222-8222-222222222222'
const POST = '33333333-3333-4333-8333-333333333333'

const flags: DictationFlag[] = [
  { field: 'dueDate', level: 'UNSURE', code: 'RECALCULATED', detail: 'KI: Fr 11.12.' },
  { field: 'title', level: 'UNSURE', code: 'RECOGNITION_FIX', detail: 'gehört: ‹Rüben Lee›' },
]
const hints: DictationHint[] = [{ code: 'RECURRENCE', detail: 'jeden Montag' }]

function unwrap<D>(result: DraftFormResult<D>): D {
  if (!result.ok) throw new Error(`Formular ungültig: ${JSON.stringify(result.fieldErrors)}`)
  return result.draft
}

function errorsOf<D>(result: DraftFormResult<D>): Record<string, string> {
  if (result.ok) throw new Error('Formular wäre gültig')
  return result.fieldErrors
}

const task: DictationTaskDraft = {
  kind: 'TASK',
  title: 'Steuererklärung abschicken',
  fragment: '… bis Freitag die Steuererklärung abschicken',
  flags,
  hints,
  duplicate: {
    source: 'EXISTING',
    entityKind: 'TASK',
    entityId: 'task-1',
    label: 'Aufgabe Steuererklärung abschicken, bis Fr 04.12.',
    match: 'TITLE',
  },
  description: 'um 07:00\nOrt: Gemeindehaus',
  fromDate: '2026-12-03',
  dueDate: '2026-12-04',
  estimatedMinutes: 45,
  places: [],
  steps: [],
  stepAfter: [],
  template: null,
  errands: [],
  tagIds: ['tag-arbeit'],
}

const timedEvent: DictationEventDraft = {
  kind: 'EVENT',
  title: 'Zahnarzt',
  fragment: 'Zahnarzt am Donnerstag um halb drei',
  flags: [{ field: 'startTime', level: 'UNSURE', code: 'MORNING_OR_EVENING', detail: null }],
  hints: [],
  duplicate: { source: 'IN_DICTATION', firstEntryId: 'entry-1' },
  allDay: false,
  date: '2026-12-03',
  endDate: null,
  startTime: '14:30',
  endTime: '15:30',
  location: 'Praxis Meier',
  placeId: null,
  description: 'Röntgenbild mitnehmen',
  busy: true,
  tagIds: ['tag-familie'],
}

const item: DictationItemDraft = {
  kind: 'ITEM',
  title: 'Milch',
  fragment: 'Milch beim Coop oder bei der Migros',
  flags: [{ field: 'shops', level: 'INVALID', code: 'SHOP_AMBIGUOUS', detail: null }],
  hints: [],
  duplicate: null,
  quantity: '2 l',
  note: 'laktosefrei',
  neededBy: '2026-12-05',
  shops: [
    { kind: 'MATCH', shopId: COOP },
    { kind: 'NEW', newShop: 'Volg Dorf' },
    { kind: 'AMBIGUOUS', query: 'Coop', shopIds: [COOP, MIGROS] },
  ],
  relist: true,
}

const shipment: DictationShipmentDraft = {
  kind: 'SHIPMENT',
  title: 'Galaxus Monitor',
  fragment: 'Paket von Galaxus liegt auf der Post bereit',
  flags: [{ field: 'shipmentType', level: 'UNSURE', code: 'SHIPMENT_TYPE_UNSURE', detail: null }],
  hints: [],
  duplicate: null,
  shipmentType: 'READY',
  merchant: { kind: 'NEW', newShop: 'Galaxus' },
  pickupPlace: { kind: 'MATCH', shopId: POST },
  expectedOn: null,
  pickupUntil: '2026-12-09',
  sendBy: null,
  tracking: '99.00.1234.5678',
  note: 'Ausweis mitnehmen',
  planTask: true,
}

// ── Läden ────────────────────────────────────────────────────────────────────

describe('Ladenbezug ↔ Wert der Auswahl', () => {
  it('Treffer ist die Id, neu ist new:<Name>', () => {
    expect(shopRefToSelectValue({ kind: 'MATCH', shopId: COOP })).toBe(COOP)
    expect(shopRefToSelectValue({ kind: 'NEW', newShop: 'Volg Dorf' })).toBe('new:Volg Dorf')
    expect(shopRefToSelectValue(null)).toBeNull()
    expect(selectValueToShopRef(COOP)).toEqual({ kind: 'MATCH', shopId: COOP })
    expect(selectValueToShopRef('new:Volg Dorf')).toEqual({ kind: 'NEW', newShop: 'Volg Dorf' })
    expect(newShopNameOf('new:Volg Dorf')).toBe('Volg Dorf')
    expect(newShopNameOf(COOP)).toBeNull()
  })

  it('leer und «new:» ohne Namen ergeben keinen Laden', () => {
    expect(selectValueToShopRef(null)).toBeNull()
    expect(selectValueToShopRef('')).toBeNull()
    expect(selectValueToShopRef('new:   ')).toBeNull()
  })

  it('mehrdeutig kommt verlustfrei zurück', () => {
    const ref: DictationShopRef = {
      kind: 'AMBIGUOUS',
      query: 'Coop: «City»',
      shopIds: [COOP, MIGROS],
    }
    const value = shopRefToSelectValue(ref)
    expect(value?.startsWith('ambiguous:')).toBe(true)
    expect(selectValueToShopRef(value)).toEqual(ref)
    expect(ambiguousShopOf(value)).toEqual({ query: 'Coop: «City»', shopIds: [COOP, MIGROS] })
    expect(selectValueToShopRef('ambiguous:kaputt')).toBeNull()
  })

  it('«+ Neuer Laden» legt nichts an: bekannter Name gilt, sonst new:', () => {
    const shops = [
      { id: COOP, name: 'Coop' },
      { id: MIGROS, name: 'Müller Reformhaus' },
    ]
    expect(draftShopValueForName('  coop ', shops)).toBe(COOP)
    expect(draftShopValueForName('Mueller  Reformhaus', shops)).toBe(MIGROS)
    expect(draftShopValueForName('Volg  Dorf', shops)).toBe('new:Volg Dorf')
    expect(draftShopValueForName('   ', shops)).toBeNull()
  })
})

// ── Aufgabe ──────────────────────────────────────────────────────────────────

describe('Aufgabe', () => {
  it('Hin- und Rückweg ohne Verlust', () => {
    const form = taskDraftToForm(task)
    expect(form).toEqual({
      title: 'Steuererklärung abschicken',
      descriptionMd: 'um 07:00\nOrt: Gemeindehaus',
      earliestStartAt: '2026-12-03',
      latestEndAt: '2026-12-04',
      estimatedDurationMinutes: '45',
      tagIds: ['tag-arbeit'],
      placeIds: [],
    })
    expect(unwrap(taskFormToDraft(form, task))).toEqual(task)
  })

  it('die Orte bleiben (die Karte bearbeitet sie, Paket D1)', () => {
    const places: DictationTaskDraft['places'] = [
      { kind: 'MATCH', shopId: 'shop-uster' },
      { kind: 'NEW', newShop: 'Waschportal', online: true },
    ]
    const withPlaces = { ...task, places }
    expect(unwrap(taskFormToDraft(taskDraftToForm(withPlaces), withPlaces)).places).toEqual(places)
  })

  it('Schritte, Reihenfolge und Vorlage überstehen den Dialog, auch mit neuem Titel', () => {
    const ordered: DictationTaskDraft = {
      ...task,
      steps: ['Füllen', 'In den Trockner'],
      stepAfter: [null, 90],
      template: { id: 'v1', name: 'Wäsche', stepCount: 3, use: false },
    }
    const form = { ...taskDraftToForm(ordered), title: 'Wäsche' }
    expect(unwrap(taskFormToDraft(form, ordered))).toEqual({ ...ordered, title: 'Wäsche' })
  })

  // «Details …» zeigt die bekannten Orte als Auswahl; neue und mehrdeutige bleiben (Karte).
  it('«Details …»: bekannte Orte wählbar, neue bleiben stehen', () => {
    const places: DictationTaskDraft['places'] = [
      { kind: 'MATCH', shopId: 'shop-uster' },
      { kind: 'NEW', newShop: 'Waschportal', online: true },
      { kind: 'AMBIGUOUS', query: 'Migros', shopIds: ['m1', 'm2'] },
    ]
    const withPlaces = { ...task, places }
    const form = taskDraftToForm(withPlaces)
    expect(form.placeIds).toEqual(['shop-uster'])
    expect(draftOtherPlaces(withPlaces)).toEqual([
      { label: 'Waschportal (online)', ambiguous: false },
      { label: 'Migros', ambiguous: true },
    ])
    const changed = unwrap(
      taskFormToDraft({ ...form, placeIds: ['shop-wetzikon', 'shop-wetzikon'] }, withPlaces),
    )
    expect(changed.places).toEqual([
      { kind: 'MATCH', shopId: 'shop-wetzikon' },
      { kind: 'NEW', newShop: 'Waschportal', online: true },
      { kind: 'AMBIGUOUS', query: 'Migros', shopIds: ['m1', 'm2'] },
    ])
  })

  it('leere Felder werden null; Satzteil, Marken, Hinweise und Duplikat bleiben', () => {
    const draft = unwrap(
      taskFormToDraft(
        {
          ...taskDraftToForm(task),
          title: '  Steuern  ',
          descriptionMd: '   ',
          earliestStartAt: '',
          latestEndAt: '',
          estimatedDurationMinutes: ' ',
          tagIds: [],
        },
        task,
      ),
    )
    expect(draft).toMatchObject({
      title: 'Steuern',
      description: null,
      fromDate: null,
      dueDate: null,
      estimatedMinutes: null,
      places: [],
      tagIds: [],
    })
    expect(draft.fragment).toBe(task.fragment)
    expect(draft.flags).toEqual(task.flags)
    expect(draft.hints).toEqual(task.hints)
    expect(draft.duplicate).toEqual(task.duplicate)
  })

  it('ein leerer Titel geht durch (die Karte markiert ihn rot)', () => {
    expect(unwrap(taskFormToDraft({ ...taskDraftToForm(task), title: '' }, task)).title).toBe('')
  })

  it('Dauer muss eine ganze Zahl über 0 sein', () => {
    for (const value of ['abc', '0', '-5', '1.5']) {
      const errors = errorsOf(
        taskFormToDraft({ ...taskDraftToForm(task), estimatedDurationMinutes: value }, task),
      )
      expect(errors.estimatedDurationMinutes).toBe('Dauer in ganzen Minuten eingeben.')
    }
  })

  it('zu lange Texte melden sich unter dem Formularfeld', () => {
    const errors = errorsOf(
      taskFormToDraft({ ...taskDraftToForm(task), title: 'x'.repeat(501) }, task),
    )
    expect(errors.title).toBe('Höchstens 500 Zeichen.')
  })
})

// ── Termin ───────────────────────────────────────────────────────────────────

describe('Termin', () => {
  it('Hin- und Rückweg ohne Verlust (mit Uhrzeit)', () => {
    const form = eventDraftToForm(timedEvent)
    expect(form).toEqual({
      title: 'Zahnarzt',
      isAllDay: false,
      day: '2026-12-03',
      startTime: '14:30',
      endTime: '15:30',
      endDay: '',
      location: 'Praxis Meier',
      placeId: null,
      busy: true,
      descriptionMd: 'Röntgenbild mitnehmen',
      tagIds: ['tag-familie'],
    })
    expect(unwrap(eventFormToDraft(form, timedEvent))).toEqual(timedEvent)
  })

  it('Ort aus der Liste bleibt verknüpft; ohne Text keine Verknüpfung (Paket D1)', () => {
    const linked = { ...timedEvent, placeId: 'shop-praxis' }
    const form = eventDraftToForm(linked)
    expect(form.placeId).toBe('shop-praxis')
    expect(unwrap(eventFormToDraft(form, linked))).toEqual(linked)
    const cleared = unwrap(eventFormToDraft({ ...form, location: '  ' }, linked))
    expect(cleared).toMatchObject({ location: null, placeId: null })
  })

  it('Hin- und Rückweg ohne Verlust (ganztägig, mehrtägig, belegt keine Zeit)', () => {
    const holidays: DictationEventDraft = {
      ...timedEvent,
      title: 'Ferien',
      allDay: true,
      date: '2026-12-23',
      endDate: '2026-12-27',
      startTime: null,
      endTime: null,
      location: null,
      description: null,
      busy: false,
      tagIds: [],
    }
    const form = eventDraftToForm(holidays)
    expect(form).toMatchObject({ isAllDay: true, day: '2026-12-23', endDay: '2026-12-27' })
    expect(form.busy).toBe(false)
    expect(unwrap(eventFormToDraft(form, holidays))).toEqual(holidays)
  })

  it('«wie Beginn» bleibt in der bisherigen Schreibweise (null bzw. gleicher Tag)', () => {
    const sameDay: DictationEventDraft = { ...timedEvent, endDate: '2026-12-03' }
    expect(unwrap(eventFormToDraft(eventDraftToForm(sameDay), sameDay))).toEqual(sameDay)
    const allDayNull: DictationEventDraft = {
      ...timedEvent,
      allDay: true,
      startTime: null,
      endTime: null,
      endDate: null,
    }
    expect(unwrap(eventFormToDraft(eventDraftToForm(allDayNull), allDayNull))).toEqual(allDayNull)
  })

  it('leeres Ende bleibt leer (kein «+ 60 Minuten»)', () => {
    const noEnd: DictationEventDraft = {
      ...timedEvent,
      endTime: null,
      flags: [{ field: 'endTime', level: 'INVALID', code: 'END_MISSING', detail: null }],
    }
    const form = eventDraftToForm(noEnd)
    expect(form.endTime).toBe('')
    expect(eventNextDayHint(form)).toBeNull()
    const back = unwrap(eventFormToDraft(form, noEnd))
    expect(back.endTime).toBeNull()
    expect(back.endDate).toBeNull()
    expect(back).toEqual(noEnd)
  })

  it('leerer Beginn bleibt leer', () => {
    const noStart: DictationEventDraft = { ...timedEvent, startTime: null, endTime: null }
    const form = eventDraftToForm(noStart)
    expect(form.startTime).toBe('')
    expect(unwrap(eventFormToDraft(form, noStart))).toEqual(noStart)
  })

  it('Ende vor Beginn heisst Folgetag', () => {
    const form = { ...eventDraftToForm(timedEvent), startTime: '22:00', endTime: '01:00' }
    expect(eventNextDayHint(form)).toBe('endet am Folgetag')
    const back = unwrap(eventFormToDraft(form, timedEvent))
    expect(back.startTime).toBe('22:00')
    expect(back.endTime).toBe('01:00')
    expect(back.endDate).toBe('2026-12-04')
    // Ende gleich Beginn: ebenfalls Folgetag (24 Stunden), wie im Entwurf.
    expect(unwrap(eventFormToDraft({ ...form, endTime: '22:00' }, timedEvent)).endDate).toBe(
      '2026-12-04',
    )
  })

  it('über Monats- und Jahresgrenze', () => {
    const form = {
      ...eventDraftToForm(timedEvent),
      day: '2026-12-31',
      startTime: '23:00',
      endTime: '00:30',
    }
    expect(unwrap(eventFormToDraft(form, timedEvent)).endDate).toBe('2027-01-01')
  })

  it('ein Termin über Mitternacht aus dem Diktat kommt unverändert zurück', () => {
    const overnight: DictationEventDraft = {
      ...timedEvent,
      startTime: '22:00',
      endTime: '01:00',
      endDate: '2026-12-04',
      flags: [{ field: 'endTime', level: 'UNSURE', code: 'NEXT_DAY', detail: null }],
    }
    const form = eventDraftToForm(overnight)
    expect(form.endDay).toBe('')
    expect(eventNextDayHint(form)).toBe('endet am Folgetag')
    expect(unwrap(eventFormToDraft(form, overnight))).toEqual(overnight)
    // Wird das Ende auf den selben Abend gelegt, fällt der Folgetag weg.
    const sameEvening = unwrap(eventFormToDraft({ ...form, endTime: '23:30' }, overnight))
    expect(sameEvening.endDate).toBeNull()
  })

  it('ein mehrtägiger Termin mit Uhrzeit behält seinen Endtag', () => {
    const multi: DictationEventDraft = { ...timedEvent, endDate: '2026-12-05' }
    const form = eventDraftToForm(multi)
    expect(form.endDay).toBe('2026-12-05')
    expect(eventNextDayHint(form)).toBeNull()
    expect(unwrap(eventFormToDraft(form, multi))).toEqual(multi)
  })

  it('Ende vor dem ersten Tag wird gemeldet', () => {
    const form = { ...eventDraftToForm(timedEvent), isAllDay: true, endDay: '2026-12-01' }
    expect(errorsOf(eventFormToDraft(form, timedEvent)).endDay).toBe(
      'Das Ende liegt vor dem Beginn.',
    )
  })

  it('ganztägig schaltet die Uhrzeiten ab, zurück kommen sie wieder', () => {
    const form = { ...eventDraftToForm(timedEvent), isAllDay: true }
    const allDay = unwrap(eventFormToDraft(form, timedEvent))
    expect(allDay).toMatchObject({ allDay: true, startTime: null, endTime: null, endDate: null })
    const timed = unwrap(eventFormToDraft({ ...form, isAllDay: false }, timedEvent))
    expect(timed).toEqual(timedEvent)
  })

  it('«Belegt keine Zeit» ist busy', () => {
    const form = { ...eventDraftToForm(timedEvent), busy: false }
    expect(unwrap(eventFormToDraft(form, timedEvent)).busy).toBe(false)
  })

  it('Satzteil, Marken, Hinweise und Duplikat bleiben', () => {
    const back = unwrap(
      eventFormToDraft({ ...eventDraftToForm(timedEvent), title: 'Dentalhygiene' }, timedEvent),
    )
    expect(back.title).toBe('Dentalhygiene')
    expect(back.fragment).toBe(timedEvent.fragment)
    expect(back.flags).toEqual(timedEvent.flags)
    expect(back.hints).toEqual(timedEvent.hints)
    expect(back.duplicate).toEqual(timedEvent.duplicate)
  })
})

// ── Besorgen ─────────────────────────────────────────────────────────────────

describe('Besorgen', () => {
  it('Hin- und Rückweg ohne Verlust (Treffer, neuer und mehrdeutiger Laden)', () => {
    const form = itemDraftToForm(item)
    expect(form.name).toBe('Milch')
    expect(form.shops[0]).toBe(COOP)
    expect(form.shops[1]).toBe('new:Volg Dorf')
    expect(form.shops[2]?.startsWith('ambiguous:')).toBe(true)
    expect(unwrap(itemFormToDraft(form, item))).toEqual(item)
  })

  it('new:-Wert aus der Auswahl wird ein NEW-Bezug, leere Zeilen fallen weg', () => {
    const draft = unwrap(
      itemFormToDraft({ ...itemDraftToForm(item), shops: [null, 'new:Landi', '', MIGROS] }, item),
    )
    expect(draft.shops).toEqual([
      { kind: 'NEW', newShop: 'Landi' },
      { kind: 'MATCH', shopId: MIGROS },
    ])
  })

  it('ohne Laden bleibt die Liste leer; relist, Marken und Satzteil bleiben', () => {
    const draft = unwrap(
      itemFormToDraft({ name: ' Brot ', quantity: ' ', note: '', neededBy: '', shops: [] }, item),
    )
    expect(draft).toMatchObject({
      title: 'Brot',
      quantity: null,
      note: null,
      neededBy: null,
      shops: [],
      relist: true,
    })
    expect(draft.fragment).toBe(item.fragment)
    expect(draft.flags).toEqual(item.flags)
    expect(draft.duplicate).toBeNull()
  })

  it('derselbe Laden zweimal wird gemeldet (auch als neuer Laden)', () => {
    const errors = errorsOf(
      itemFormToDraft(
        { ...itemDraftToForm(item), shops: [COOP, 'new:Landi', COOP, 'new:landi'] },
        item,
      ),
    )
    expect(errors).toEqual({
      'shops.2.shopId': 'Dieser Ort steht schon in der Liste.',
      'shops.3.shopId': 'Dieser Ort steht schon in der Liste.',
    })
  })

  it('Name und Menge haben Höchstlängen', () => {
    const errors = errorsOf(
      itemFormToDraft(
        { ...itemDraftToForm(item), name: 'x'.repeat(201), quantity: 'y'.repeat(51) },
        item,
      ),
    )
    expect(errors.name).toBe('Höchstens 200 Zeichen.')
    expect(errors.quantity).toBe('Höchstens 50 Zeichen.')
  })
})

// ── Sendung ──────────────────────────────────────────────────────────────────

describe('Sendung', () => {
  it('Hin- und Rückweg ohne Verlust', () => {
    const form = shipmentDraftToForm(shipment)
    expect(form).toEqual({
      shipmentType: 'READY',
      title: 'Galaxus Monitor',
      shopId: 'new:Galaxus',
      pickupShopId: POST,
      tracking: '99.00.1234.5678',
      expectedOn: '',
      pickupUntil: '2026-12-09',
      sendBy: '',
      note: 'Ausweis mitnehmen',
      planTask: true,
    })
    expect(unwrap(shipmentFormToDraft(form, shipment))).toEqual(shipment)
  })

  it('jede Art übersteht den Hin- und Rückweg', () => {
    const variants: DictationShipmentDraft[] = [
      {
        ...shipment,
        shipmentType: 'EXPECTED',
        expectedOn: '2026-12-07',
        pickupUntil: null,
        pickupPlace: null,
        planTask: false,
      },
      {
        ...shipment,
        shipmentType: 'RETURN',
        pickupUntil: null,
        sendBy: '2026-12-10',
        planTask: true,
      },
      {
        ...shipment,
        shipmentType: 'RETURN',
        pickupUntil: null,
        pickupPlace: null,
        sendBy: '2026-12-10',
        planTask: false,
      },
      {
        ...shipment,
        shipmentType: 'SEND',
        merchant: null,
        pickupUntil: null,
        sendBy: '2026-12-10',
        planTask: true,
      },
      {
        ...shipment,
        shipmentType: null,
        pickupUntil: null,
        expectedOn: '2026-12-07',
        planTask: false,
      },
      { ...shipment, title: '', tracking: null, note: null, merchant: null },
    ]
    for (const variant of variants) {
      expect(unwrap(shipmentFormToDraft(shipmentDraftToForm(variant), variant))).toEqual(variant)
    }
  })

  it('leerer Titel ist gültig, die Sendungsnummer bleibt, wie sie ist', () => {
    const draft = unwrap(
      shipmentFormToDraft(
        { ...shipmentDraftToForm(shipment), title: '  ', tracking: ' 99 00 1234 5678 ' },
        shipment,
      ),
    )
    expect(draft.title).toBe('')
    expect(draft.tracking).toBe('99 00 1234 5678')
  })

  it('new:-Werte bei Händler und Abholort', () => {
    const draft = unwrap(
      shipmentFormToDraft(
        { ...shipmentDraftToForm(shipment), shopId: COOP, pickupShopId: 'new:Post Dorf' },
        shipment,
      ),
    )
    expect(draft.merchant).toEqual({ kind: 'MATCH', shopId: COOP })
    expect(draft.pickupPlace).toEqual({ kind: 'NEW', newShop: 'Post Dorf' })
  })

  it('Art wechseln nimmt das Datum mit und richtet «einplanen» neu aus', () => {
    const ready = shipmentDraftToForm(shipment)
    const send = changeShipmentFormType(ready, 'SEND')
    expect(send).toMatchObject({ shipmentType: 'SEND', pickupUntil: '', sendBy: '2026-12-09' })
    expect(send.planTask).toBe(true) // Abgabeort gesetzt
    const expected = changeShipmentFormType(send, 'EXPECTED')
    expect(expected).toMatchObject({ sendBy: '', expectedOn: '2026-12-09', planTask: false })
    const back = changeShipmentFormType(expected, 'READY')
    expect(back).toMatchObject({ expectedOn: '', pickupUntil: '2026-12-09', planTask: true })
    expect(changeShipmentFormType(back, 'READY')).toBe(back)
  })

  it('ohne Art: das erste Datum wandert ins Feld der gewählten Art', () => {
    const open = {
      ...shipmentDraftToForm(shipment),
      shipmentType: null,
      pickupUntil: '',
      expectedOn: '2026-12-07',
    }
    expect(shipmentForeignDates(open)).toEqual([])
    expect(changeShipmentFormType(open, 'RETURN')).toMatchObject({
      shipmentType: 'RETURN',
      expectedOn: '',
      sendBy: '2026-12-07',
    })
  })

  it('ein Datum, das nicht zur Art passt, wird genannt und bleibt sichtbar', () => {
    const form = {
      ...shipmentDraftToForm(shipment),
      shipmentType: 'SEND' as const,
      sendBy: '2026-12-10',
    }
    expect(shipmentForeignDates(form)).toEqual(['pickupUntil'])
    expect(shipmentVisibleFields(form)).toMatchObject({ pickupUntil: true, sendBy: true })
  })

  it('sichtbare Felder je Art', () => {
    const base = {
      ...shipmentDraftToForm(shipment),
      shopId: null,
      pickupShopId: null,
      pickupUntil: '',
    }
    expect(shipmentVisibleFields({ ...base, shipmentType: 'EXPECTED' })).toEqual({
      merchant: true,
      expectedOn: true,
      pickupUntil: false,
      sendBy: false,
      place: false,
    })
    expect(shipmentVisibleFields({ ...base, shipmentType: 'READY' })).toMatchObject({
      pickupUntil: true,
      place: true,
      sendBy: false,
    })
    expect(shipmentVisibleFields({ ...base, shipmentType: 'SEND' })).toEqual({
      merchant: false,
      expectedOn: false,
      pickupUntil: false,
      sendBy: true,
      place: true,
    })
  })

  it('«einplanen» gilt nur, wo es auch beim Anlegen von Hand gilt', () => {
    const form = {
      ...shipmentDraftToForm(shipment),
      shipmentType: 'RETURN' as const,
      pickupShopId: null,
      planTask: true,
    }
    expect(unwrap(shipmentFormToDraft(form, shipment)).planTask).toBe(false)
    const unticked = { ...shipmentDraftToForm(shipment), planTask: false }
    expect(unwrap(shipmentFormToDraft(unticked, shipment)).planTask).toBe(false)
  })

  it('Satzteil, Marken, Hinweise und Duplikat bleiben', () => {
    const withDuplicate: DictationShipmentDraft = {
      ...shipment,
      hints,
      duplicate: {
        source: 'EXISTING',
        entityKind: 'SHIPMENT',
        entityId: 'shipment-1',
        label: 'Sendung Galaxus Monitor (gleiche Sendungsnummer)',
        match: 'TRACKING',
      },
    }
    const back = unwrap(
      shipmentFormToDraft({ ...shipmentDraftToForm(withDuplicate), note: '' }, withDuplicate),
    )
    expect(back.note).toBeNull()
    expect(back.fragment).toBe(withDuplicate.fragment)
    expect(back.flags).toEqual(withDuplicate.flags)
    expect(back.hints).toEqual(hints)
    expect(back.duplicate).toEqual(withDuplicate.duplicate)
  })

  it('Titel höchstens 300 Zeichen', () => {
    const errors = errorsOf(
      shipmentFormToDraft({ ...shipmentDraftToForm(shipment), title: 'x'.repeat(301) }, shipment),
    )
    expect(errors.title).toBe('Höchstens 300 Zeichen.')
  })
})
