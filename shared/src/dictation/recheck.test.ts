import { describe, expect, it } from 'vitest'
import type {
  DictationDraft,
  DictationEventDraft,
  DictationExistingDuplicate,
  DictationFlag,
  DictationItemDraft,
  DictationShipmentDraft,
  DictationTaskDraft,
} from '../contracts/dictation.js'
import { HEUTE, SHOPS, TAGS, context, modelEntry, said, saidTime } from './__fixtures__/entwurf.js'
import { MESSREIHE } from './__fixtures__/messreihe.js'
import { switchCardKind } from './convert.js'
import { buildParsedCards, draftFromModelEntry, initialChecked } from './draft-from-model.js'
import {
  ackOf,
  applyDraftEdit,
  recheckDraft,
  reconcileReview,
  validateDraft,
  type DictationRecheckContext,
  type DictationReviewCard,
} from './recheck.js'

const TAG_IDS = TAGS.map((t) => t.id)
const recheckCtx = (extra: Partial<DictationRecheckContext> = {}): DictationRecheckContext => ({
  today: HEUTE,
  shops: SHOPS,
  tagIds: TAG_IDS,
  duplicateCheck: null,
  ...extra,
})
const editCtx = { today: HEUTE, shops: SHOPS }

const marks = (d: DictationDraft) =>
  d.kind === 'CHANGE_NOTICE' ? [] : d.flags.map((f) => `${f.field} ${f.level} ${f.code}`)

const base = { fragment: '', flags: [] as DictationFlag[], hints: [], duplicate: null }

function taskDraft(extra: Partial<DictationTaskDraft> = {}): DictationTaskDraft {
  return {
    kind: 'TASK',
    title: 'Steuererklärung abschicken',
    ...base,
    description: null,
    fromDate: null,
    dueDate: '2026-12-04',
    estimatedMinutes: null,
    places: [],
    steps: [],
    stepAfter: [],
    template: null,
    errands: [],
    tagIds: [],
    ...extra,
  }
}

function eventDraft(extra: Partial<DictationEventDraft> = {}): DictationEventDraft {
  return {
    kind: 'EVENT',
    title: 'Zahnarzt',
    ...base,
    allDay: false,
    date: '2026-12-03',
    endDate: null,
    startTime: '14:30',
    endTime: '15:30',
    location: null,
    placeId: null,
    description: null,
    busy: true,
    tagIds: [],
    ...extra,
  }
}

function itemDraft(extra: Partial<DictationItemDraft> = {}): DictationItemDraft {
  return {
    kind: 'ITEM',
    title: 'Milch',
    ...base,
    quantity: null,
    note: null,
    neededBy: null,
    shops: [],
    relist: false,
    ...extra,
  }
}

function shipmentDraft(extra: Partial<DictationShipmentDraft> = {}): DictationShipmentDraft {
  return {
    kind: 'SHIPMENT',
    title: 'Paket',
    ...base,
    shipmentType: 'EXPECTED',
    merchant: null,
    pickupPlace: null,
    expectedOn: null,
    pickupUntil: null,
    sendBy: null,
    tracking: null,
    note: null,
    planTask: false,
    ...extra,
  }
}

const existing = (entityId: string, kind: 'TASK' | 'EVENT' | 'ITEM' | 'SHIPMENT' = 'ITEM') =>
  ({
    source: 'EXISTING',
    entityKind: kind,
    entityId,
    label: 'Besorgung Milch (auf der Liste)',
    match: 'TITLE',
  }) satisfies DictationExistingDuplicate

function review(entryId: string, draft: DictationDraft, extra: Partial<DictationReviewCard> = {}) {
  return {
    entryId,
    draft,
    checked: initialChecked(draft),
    duplicateAck: null,
    lostCheck: false,
    ...extra,
  }
}

describe('validateDraft', () => {
  it('KIND_MISSING und TITLE_MISSING bei einer Karte ohne Art', () => {
    const d = validateDraft({ kind: 'UNTYPED', title: ' ', ...base })
    expect(marks(d)).toEqual(['kind INVALID KIND_MISSING', 'title INVALID TITLE_MISSING'])
  })

  it('TITLE_MISSING bei Aufgabe, Termin, Artikel, nicht bei der Sendung', () => {
    expect(marks(validateDraft(taskDraft({ title: '' })))).toEqual(['title INVALID TITLE_MISSING'])
    expect(marks(validateDraft(itemDraft({ title: '  ' })))).toEqual([
      'title INVALID TITLE_MISSING',
    ])
    expect(marks(validateDraft(eventDraft({ title: '' })))).toEqual(['title INVALID TITLE_MISSING'])
    expect(marks(validateDraft(shipmentDraft({ title: '' })))).toEqual([])
  })

  it('DATE_MISSING, START_MISSING, END_MISSING', () => {
    expect(
      marks(validateDraft(eventDraft({ date: null, startTime: null, endTime: null }))),
    ).toEqual([
      'date INVALID DATE_MISSING',
      'startTime INVALID START_MISSING',
      'endTime INVALID END_MISSING',
    ])
    expect(
      marks(validateDraft(eventDraft({ allDay: true, startTime: null, endTime: null }))),
    ).toEqual([])
  })

  it('END_BEFORE_START am selben Tag und bei einem Enddatum vor dem Beginn', () => {
    expect(marks(validateDraft(eventDraft({ startTime: '15:00', endTime: '14:00' })))).toEqual([
      'endTime INVALID END_BEFORE_START',
    ])
    expect(
      marks(
        validateDraft(eventDraft({ startTime: '22:00', endTime: '01:00', endDate: '2026-12-04' })),
      ),
    ).toEqual([])
    expect(
      marks(validateDraft(eventDraft({ allDay: true, date: '2026-12-05', endDate: '2026-12-04' }))),
    ).toEqual(['endDate INVALID END_BEFORE_START'])
  })

  it('FROM_AFTER_DUE', () => {
    expect(
      marks(validateDraft(taskDraft({ fromDate: '2026-12-05', dueDate: '2026-12-04' }))),
    ).toEqual(['fromDate INVALID FROM_AFTER_DUE'])
  })

  it('SHOP_AMBIGUOUS und SHOP_DELETED (nur mit Läden)', () => {
    const ambiguous = itemDraft({
      shops: [{ kind: 'AMBIGUOUS', query: 'Co', shopIds: ['shop-coop', 'shop-coop-city'] }],
    })
    expect(marks(validateDraft(ambiguous))).toEqual(['shops INVALID SHOP_AMBIGUOUS'])
    const deleted = itemDraft({ shops: [{ kind: 'MATCH', shopId: 'shop-weg' }] })
    expect(marks(validateDraft(deleted, SHOPS))).toEqual(['shops INVALID SHOP_DELETED'])
    expect(marks(validateDraft(deleted))).toEqual([])
    // Ohne Läden bleibt eine bestehende Marke stehen.
    expect(marks(validateDraft(validateDraft(deleted, SHOPS)))).toEqual([
      'shops INVALID SHOP_DELETED',
    ])
    const merchant = shipmentDraft({ merchant: { kind: 'MATCH', shopId: 'shop-weg' } })
    expect(marks(validateDraft(merchant, SHOPS))).toEqual(['merchant INVALID SHOP_DELETED'])
  })

  it('SHIPMENT_TYPE_MISSING und WRONG_FOR_SHIPMENT_TYPE', () => {
    expect(marks(validateDraft(shipmentDraft({ shipmentType: null })))).toEqual([
      'shipmentType INVALID SHIPMENT_TYPE_MISSING',
    ])
    expect(
      marks(validateDraft(shipmentDraft({ shipmentType: 'SEND', expectedOn: '2026-12-04' }))),
    ).toEqual(['expectedOn INVALID WRONG_FOR_SHIPMENT_TYPE'])
    expect(
      marks(validateDraft(shipmentDraft({ shipmentType: 'RETURN', pickupUntil: '2026-12-04' }))),
    ).toEqual(['pickupUntil INVALID WRONG_FOR_SHIPMENT_TYPE'])
    expect(
      marks(validateDraft(shipmentDraft({ shipmentType: 'READY', sendBy: '2026-12-04' }))),
    ).toEqual(['sendBy INVALID WRONG_FOR_SHIPMENT_TYPE'])
  })

  it('ersetzt veraltete INVALID-Marken, lässt gelbe und solche zu verworfenen Werten stehen', () => {
    const d = taskDraft({
      flags: [
        { field: 'title', level: 'INVALID', code: 'TITLE_MISSING', detail: null },
        { field: 'dueDate', level: 'UNSURE', code: 'RECALCULATED', detail: 'KI: Fr 11.12.' },
        { field: 'fromDate', level: 'INVALID', code: 'INVALID_DATE', detail: null },
      ],
    })
    expect(marks(validateDraft(d))).toEqual([
      'dueDate UNSURE RECALCULATED',
      'fromDate INVALID INVALID_DATE',
    ])
  })

  it('setzt jede INVALID-Marke nur einmal; Hinweiskarten bleiben unverändert', () => {
    const d = validateDraft(validateDraft(eventDraft({ date: null })))
    expect(marks(d)).toEqual(['date INVALID DATE_MISSING'])
    const notice = { kind: 'CHANGE_NOTICE' as const, title: 'x', fragment: '' }
    expect(validateDraft(notice)).toBe(notice)
  })
})

describe('recheckDraft (Wiederöffnen)', () => {
  it('Vergangenheit: ein inzwischen vergangenes Datum wird PAST', () => {
    const d = recheckDraft(
      taskDraft({ dueDate: '2026-12-03' }),
      recheckCtx({ today: '2026-12-05' }),
    )
    expect(marks(d)).toEqual(['dueDate PAST PAST'])
  })

  it('PAST verschwindet, wenn das Datum nicht mehr vorbei ist', () => {
    const past = recheckDraft(taskDraft({ dueDate: '2026-12-01' }), recheckCtx())
    expect(marks(past)).toEqual(['dueDate PAST PAST'])
    const fixed = applyDraftEdit(past as DictationTaskDraft, { dueDate: '2026-12-10' }, editCtx)
    expect(marks(fixed)).toEqual([])
    const stale = taskDraft({
      dueDate: '2026-12-10',
      flags: [{ field: 'dueDate', level: 'PAST', code: 'PAST', detail: null }],
    })
    expect(marks(recheckDraft(stale, recheckCtx()))).toEqual([])
  })

  it('gelöschter Laden → SHOP_DELETED', () => {
    const d = recheckDraft(
      itemDraft({ shops: [{ kind: 'MATCH', shopId: 'shop-migros' }] }),
      recheckCtx({ shops: SHOPS.filter((s) => s.id !== 'shop-migros') }),
    )
    expect(marks(d)).toEqual(['shops INVALID SHOP_DELETED'])
  })

  it('neuer Laden, den es inzwischen gibt → MATCH', () => {
    const d = recheckDraft(
      shipmentDraft({
        shipmentType: 'READY',
        pickupPlace: { kind: 'NEW', newShop: 'Landi' },
      }),
      recheckCtx({ shops: [...SHOPS, { id: 'shop-landi', name: 'Landi' }] }),
    )
    expect(d).toMatchObject({ pickupPlace: { kind: 'MATCH', shopId: 'shop-landi' } })
  })

  it('mehrdeutiger Laden mit nur noch einem Kandidaten → MATCH', () => {
    const d = recheckDraft(
      itemDraft({
        shops: [{ kind: 'AMBIGUOUS', query: 'Co', shopIds: ['shop-coop', 'shop-coop-city'] }],
      }),
      recheckCtx({ shops: SHOPS.filter((s) => s.id !== 'shop-coop-city') }),
    )
    expect(d).toMatchObject({ shops: [{ kind: 'MATCH', shopId: 'shop-coop' }] })
    expect(marks(d)).toEqual([])
  })

  it('gelöschte Tags fallen weg', () => {
    const d = recheckDraft(
      taskDraft({ tagIds: ['tag-arbeit', 'tag-haus'] }),
      recheckCtx({ tagIds: ['tag-haus'] }),
    )
    expect(d).toMatchObject({ tagIds: ['tag-haus'] })
  })

  it('EXISTING und relist aus der Neuprüfung; ohne Neuprüfung bleibt die Marke', () => {
    const marked = itemDraft({ duplicate: existing('item-milch') })
    expect(recheckDraft(marked, recheckCtx()).kind === 'ITEM').toBe(true)
    expect(recheckDraft(marked, recheckCtx())).toMatchObject({ duplicate: existing('item-milch') })
    expect(
      recheckDraft(marked, recheckCtx({ duplicateCheck: { duplicate: null, relist: true } })),
    ).toMatchObject({ duplicate: null, relist: true })
    expect(
      recheckDraft(
        itemDraft(),
        recheckCtx({ duplicateCheck: { duplicate: existing('item-milch'), relist: true } }),
      ),
    ).toMatchObject({ duplicate: existing('item-milch'), relist: false })
  })

  it('eine IN_DICTATION-Marke überlässt die Neuprüfung markRepeats', () => {
    const repeated = itemDraft({ duplicate: { source: 'IN_DICTATION', firstEntryId: 'a' } })
    expect(
      recheckDraft(repeated, recheckCtx({ duplicateCheck: { duplicate: null, relist: false } })),
    ).toMatchObject({ duplicate: { source: 'IN_DICTATION', firstEntryId: 'a' } })
  })
})

describe('applyDraftEdit', () => {
  it('entfernt Marken nur am geänderten Feld', () => {
    const d = eventDraft({
      flags: [
        { field: 'date', level: 'UNSURE', code: 'SAME_WEEKDAY', detail: null },
        { field: 'startTime', level: 'UNSURE', code: 'MORNING_OR_EVENING', detail: null },
        { field: 'title', level: 'UNSURE', code: 'RECOGNITION_FIX', detail: 'gehört: ‹x›' },
      ],
    })
    expect(marks(applyDraftEdit(d, { startTime: '20:00', endTime: '21:00' }, editCtx))).toEqual([
      'date UNSURE SAME_WEEKDAY',
      'title UNSURE RECOGNITION_FIX',
    ])
    expect(marks(applyDraftEdit(d, { date: '2026-12-09' }, editCtx))).toEqual([
      'startTime UNSURE MORNING_OR_EVENING',
      'title UNSURE RECOGNITION_FIX',
    ])
  })

  it('ein gesetztes Ende räumt «Ende fehlt» und die verworfene Endzeit ab', () => {
    const d = draftFromModelEntry(
      modelEntry({
        kind: 'EVENT',
        title: 'Sitzung',
        date: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
        endDate: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
        startTime: saidTime('10:00', 'EXACT'),
        endTime: saidTime('09:00', 'EXACT'),
      }),
      context(),
    ) as DictationEventDraft
    expect(marks(d)).toEqual(['endTime INVALID END_BEFORE_START'])
    expect(marks(applyDraftEdit(d, { endTime: '11:00' }, editCtx))).toEqual([])
  })

  it('ein vergangenes Datum wird beim Bearbeiten rot', () => {
    expect(marks(applyDraftEdit(taskDraft(), { dueDate: '2026-11-30' }, editCtx))).toEqual([
      'dueDate PAST PAST',
    ])
  })

  it('neue rote Marken aus dem neuen Stand', () => {
    expect(marks(applyDraftEdit(taskDraft(), { fromDate: '2026-12-05' }, editCtx))).toEqual([
      'fromDate INVALID FROM_AFTER_DUE',
    ])
    expect(marks(applyDraftEdit(eventDraft(), { endTime: null }, editCtx))).toEqual([
      'endTime INVALID END_MISSING',
    ])
  })

  it('ohne Änderung bleibt der Entwurf derselbe', () => {
    const d = taskDraft()
    expect(applyDraftEdit(d, { dueDate: '2026-12-04' }, editCtx)).toBe(d)
  })

  it('Tags: Änderung räumt die Marke an «tags»', () => {
    const d = taskDraft({
      flags: [{ field: 'tags', level: 'UNSURE', code: 'MODEL_UNSURE', detail: null }],
    })
    expect(marks(applyDraftEdit(d, { tagIds: ['tag-haus'] }, editCtx))).toEqual([])
  })
})

describe('reconcileReview (Haken und Duplikate)', () => {
  it('ein neues Duplikat entfernt den Haken (lostCheck)', () => {
    const card = review('a', itemDraft())
    const rechecked = {
      ...card,
      draft: recheckDraft(
        card.draft,
        recheckCtx({ duplicateCheck: { duplicate: existing('m'), relist: false } }),
      ),
    }
    const [after] = reconcileReview([rechecked], new Map())
    expect(after).toMatchObject({ checked: false, lostCheck: true })
  })

  it('ein bestätigtes Duplikat bleibt angehakt', () => {
    const draft = itemDraft({ duplicate: existing('m') })
    const card = review('a', draft, { checked: true, duplicateAck: ackOf(draft) })
    expect(reconcileReview([card], new Map())[0]).toMatchObject({ checked: true, lostCheck: false })
  })

  it('ein Duplikat zu einem anderen bestehenden Eintrag fragt neu', () => {
    const draft = itemDraft({ duplicate: existing('anderer') })
    const card = review('a', draft, {
      checked: true,
      duplicateAck: { source: 'EXISTING', entityId: 'm' },
    })
    expect(reconcileReview([card], new Map())[0]).toMatchObject({ checked: false, lostCheck: true })
  })

  it('nach Titeländerung fällt die Marke weg, der Haken bleibt', () => {
    const draft = itemDraft({ duplicate: existing('m') })
    const card = review('a', draft, { checked: true, duplicateAck: ackOf(draft) })
    const edited = {
      ...card,
      draft: applyDraftEdit(card.draft as DictationItemDraft, { title: 'Hafermilch' }, editCtx),
    }
    expect(edited.draft).toMatchObject({ duplicate: null })
    expect(reconcileReview([edited], new Map())[0]).toMatchObject({
      checked: true,
      lostCheck: false,
    })
  })

  it('nach einem Art-Wechsel wird neu bewertet', () => {
    const { cards } = buildParsedCards(
      [modelEntry({ kind: 'TASK', title: 'Zahnarzt', fragment: 'Zahnarzt' })],
      context(),
      () => 'a',
    )
    const card = {
      ...review('a', cards[0]!.draft),
      modelEntry: cards[0]!.modelEntry,
      previousDrafts: {},
    }
    const switched = switchCardKind(card, 'EVENT', context())
    const rechecked = {
      ...switched,
      draft: recheckDraft(
        switched.draft,
        recheckCtx({
          duplicateCheck: { duplicate: existing('event-zahnarzt', 'EVENT'), relist: false },
        }),
      ),
    }
    expect(reconcileReview([rechecked], new Map())[0]).toMatchObject({
      checked: false,
      lostCheck: true,
    })
  })

  it('bestätigtes IN_DICTATION bleibt angehakt, wenn die erste Karte gespeichert ist', () => {
    const [first, , second] = buildParsedCards(
      MESSREIHE['d16-zweimal-genannt']!,
      context(),
      (() => {
        let n = 0
        return () => `karte-${++n}`
      })(),
    ).cards
    const acked = review(second!.entryId, second!.draft, {
      checked: true,
      duplicateAck: ackOf(second!.draft),
    })
    expect(acked.duplicateAck).toEqual({ source: 'IN_DICTATION', firstEntryId: first!.entryId })
    // Die erste Karte ist gespeichert und weg; die Neuprüfung meldet ihren Eintrag.
    const committed = new Map([[first!.entryId, 'item-neu']])
    const rechecked = {
      ...acked,
      draft: recheckDraft(
        acked.draft,
        recheckCtx({ duplicateCheck: { duplicate: existing('item-neu'), relist: false } }),
      ),
    }
    expect(reconcileReview([rechecked], committed)[0]).toMatchObject({
      checked: true,
      lostCheck: false,
    })
    // Ein anderer bestehender Eintrag dagegen fragt neu.
    const other = {
      ...acked,
      draft: recheckDraft(
        acked.draft,
        recheckCtx({ duplicateCheck: { duplicate: existing('item-alt'), relist: false } }),
      ),
    }
    expect(reconcileReview([other], committed)[0]).toMatchObject({
      checked: false,
      lostCheck: true,
    })
  })

  it('markRepeats läuft mit: eine zweite gleiche Karte verliert den Haken', () => {
    const a = review('a', itemDraft())
    const b = review('b', itemDraft())
    const [, after] = reconcileReview([a, b], new Map())
    expect(after).toMatchObject({
      checked: false,
      lostCheck: true,
      draft: { duplicate: { source: 'IN_DICTATION', firstEntryId: 'a' } },
    })
  })

  it('Hinweiskarten sind nie angehakt', () => {
    const notice = review(
      'n',
      { kind: 'CHANGE_NOTICE', title: 'x', fragment: '' },
      { checked: true },
    )
    expect(reconcileReview([notice], new Map())[0]!.checked).toBe(false)
    expect(ackOf(notice.draft)).toBeNull()
  })
})
