import { describe, expect, it } from 'vitest'
import type {
  DictationDraft,
  DictationEventDraft,
  DictationItemDraft,
  DictationShipmentDraft,
  DictationTaskDraft,
} from '../contracts/dictation.js'
import { context, modelEntry, said, saidTime } from './__fixtures__/entwurf.js'
import {
  convertDraft,
  setShipmentType,
  switchCardKind,
  type DictationKindHistory,
} from './convert.js'
import { draftFromModelEntry } from './draft-from-model.js'
import type { DictationModelEntry } from './model-entry.js'
import { applyDraftEdit, validateDraft } from './recheck.js'

const ctx = context()
const marks = (d: DictationDraft) =>
  d.kind === 'CHANGE_NOTICE' ? [] : d.flags.map((f) => `${f.field} ${f.level} ${f.code}`)

const ZAHNARZT = modelEntry({
  kind: 'EVENT',
  title: 'Zahnarzt',
  fragment: 'Morgen um halb drei Zahnarzt in Bern',
  date: said('2026-12-03', 'TODAY_OFFSET', { offset: 1 }),
  startTime: saidTime('14:30', 'BARE'),
  durationMinutes: 60,
  location: 'Bern',
  note: 'Karte mitnehmen',
  tags: ['Familie'],
})
const STEUERN = modelEntry({
  kind: 'TASK',
  title: 'Steuererklärung abschicken',
  fragment: 'bis Freitag die Steuererklärung abschicken',
  dueDate: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
  durationMinutes: 90,
  note: 'Belege beilegen',
  tags: ['Arbeit'],
})
const MILCH = modelEntry({
  kind: 'PURCHASE',
  title: 'Milch',
  fragment: 'zwei Liter Milch im Coop bis morgen',
  quantity: '2 l',
  places: ['Coop'],
  note: 'laktosefrei',
  neededBy: said('2026-12-03', 'TODAY_OFFSET', { offset: 1 }),
})
const PAKET = modelEntry({
  kind: 'SHIPMENT',
  title: 'Mantel',
  fragment: 'der Mantel von Zalando liegt auf der Post Bahnhof',
  shipmentType: 'READY',
  merchant: 'Zalando',
  pickupPlace: 'Post Bahnhof',
  tracking: '99 00 12',
  note: 'Ausweis mitnehmen',
  pickupUntil: said('2026-12-05', 'WEEKDAY', { weekday: 6 }),
})

const build = (entry: DictationModelEntry) => draftFromModelEntry(entry, ctx)
const convert = (entry: DictationModelEntry, to: 'TASK' | 'EVENT' | 'ITEM' | 'SHIPMENT') =>
  convertDraft(build(entry), to, { modelEntry: entry }, ctx)

describe('convertDraft: Termin', () => {
  it('→ Aufgabe: Tag als ab/bis, Uhrzeit und Ort als Zeilen, Hinweis, Tags bleiben', () => {
    const d = convert(ZAHNARZT, 'TASK') as DictationTaskDraft
    expect(d).toMatchObject({
      kind: 'TASK',
      title: 'Zahnarzt',
      fromDate: '2026-12-03',
      dueDate: '2026-12-03',
      description: 'Karte mitnehmen\num 14:30 bis 15:30\nOrt: Bern',
      hints: [{ code: 'TASK_TIME', detail: '14:30' }],
      tagIds: ['tag-familie'],
      duplicate: null,
      fragment: 'Morgen um halb drei Zahnarzt in Bern',
    })
    expect(marks(d)).toEqual([])
  })

  it('→ Aufgabe: mehrtägig ganztägig wird ab/bis', () => {
    const ferien = modelEntry({
      kind: 'EVENT',
      title: 'Ferien',
      allDay: true,
      date: said('2026-12-23', 'NO_YEAR'),
      endDate: said('2026-12-27', 'NO_YEAR'),
    })
    expect(convert(ferien, 'TASK')).toMatchObject({
      fromDate: '2026-12-23',
      dueDate: '2026-12-27',
      hints: [],
    })
  })

  it('→ Besorgen: Datum wird «bis», Uhrzeit, Ort, Beschreibung in die Notiz', () => {
    expect(convert(ZAHNARZT, 'ITEM')).toMatchObject({
      kind: 'ITEM',
      neededBy: '2026-12-03',
      note: 'um 14:30 bis 15:30\nOrt: Bern\nKarte mitnehmen',
      shops: [],
      relist: false,
    })
  })

  it('→ Sendung: erwartet, gelb, Datum erwartet am', () => {
    const d = convert(ZAHNARZT, 'SHIPMENT') as DictationShipmentDraft
    expect(d).toMatchObject({
      shipmentType: 'EXPECTED',
      expectedOn: '2026-12-03',
      note: 'um 14:30 bis 15:30\nOrt: Bern\nKarte mitnehmen',
      planTask: false,
    })
    expect(marks(d)).toEqual(['shipmentType UNSURE SHIPMENT_TYPE_UNSURE'])
  })
})

describe('convertDraft: Aufgabe', () => {
  it('→ Termin: Tag, Zeiten leer und rot, Dauer als Zeile', () => {
    const d = convert(STEUERN, 'EVENT') as DictationEventDraft
    expect(d).toMatchObject({
      date: '2026-12-04',
      endDate: null,
      allDay: false,
      startTime: null,
      endTime: null,
      description: 'Belege beilegen\nGeschätzte Dauer: 1 h 30 min',
      tagIds: ['tag-arbeit'],
    })
    expect(marks(d)).toEqual(['startTime INVALID START_MISSING', 'endTime INVALID END_MISSING'])
  })

  it('→ Termin: mehrtägig ab bis wird date bis endDate', () => {
    const fenster = modelEntry({
      kind: 'TASK',
      title: 'Fenster putzen',
      dueDate: said('2026-12-06', 'WEEKEND'),
      fromDate: said('2026-12-05', 'WEEKEND'),
    })
    expect(convert(fenster, 'EVENT')).toMatchObject({ date: '2026-12-05', endDate: '2026-12-06' })
  })

  it('→ Besorgen: Frist wird «bis», Beschreibung und Dauer in die Notiz', () => {
    expect(convert(STEUERN, 'ITEM')).toMatchObject({
      title: 'Steuererklärung abschicken',
      neededBy: '2026-12-04',
      note: 'Belege beilegen\nGeschätzte Dauer: 1 h 30 min',
    })
  })

  it('→ Sendung: mit Frist «liegt bereit», ohne Frist «erwartet», immer gelb', () => {
    const withDue = convert(STEUERN, 'SHIPMENT') as DictationShipmentDraft
    expect(withDue).toMatchObject({
      shipmentType: 'READY',
      pickupUntil: '2026-12-04',
      expectedOn: null,
      // Die Dauer kennt die Sendung nicht: als Zeile in die Notiz.
      note: 'Belege beilegen\nGeschätzte Dauer: 1 h 30 min',
      planTask: true,
    })
    expect(marks(withDue)).toEqual(['shipmentType UNSURE SHIPMENT_TYPE_UNSURE'])
    const noDue = convert(modelEntry({ kind: 'TASK', title: 'Paket' }), 'SHIPMENT')
    expect(noDue).toMatchObject({ shipmentType: 'EXPECTED', expectedOn: null, planTask: false })
  })
})

describe('convertDraft: Besorgen', () => {
  it('→ Aufgabe: Name wird Titel, Orte werden mögliche Orte, Menge und Notiz als Zeilen', () => {
    expect(convert(MILCH, 'TASK')).toMatchObject({
      title: 'Milch',
      dueDate: '2026-12-03',
      fromDate: null,
      places: [{ kind: 'MATCH', shopId: 'shop-coop' }],
      description: 'Menge: 2 l\nlaktosefrei',
    })
  })

  it('→ Termin: Datum, Zeiten leer und rot, der Hauptort wird der Ort', () => {
    const d = convert(MILCH, 'EVENT')
    expect(d).toMatchObject({
      date: '2026-12-03',
      location: 'Coop',
      placeId: 'shop-coop',
      description: 'Menge: 2 l\nlaktosefrei',
    })
    expect(marks(d)).toEqual(['startTime INVALID START_MISSING', 'endTime INVALID END_MISSING'])
  })

  it('→ Sendung: erwartet, Laden wird Händler', () => {
    const d = convert(MILCH, 'SHIPMENT')
    expect(d).toMatchObject({
      shipmentType: 'EXPECTED',
      expectedOn: '2026-12-03',
      merchant: { kind: 'MATCH', shopId: 'shop-coop' },
      note: 'Menge: 2 l\nlaktosefrei',
    })
    expect(marks(d)).toEqual(['shipmentType UNSURE SHIPMENT_TYPE_UNSURE'])
  })
})

describe('convertDraft: Sendung', () => {
  it('→ Aufgabe: Frist wird «bis», Händler, Abholort, Nummer, Notiz als Zeilen', () => {
    expect(convert(PAKET, 'TASK')).toMatchObject({
      dueDate: '2026-12-05',
      fromDate: null,
      description:
        'Händler: Zalando\nAbholort: Post Bahnhof\nSendungsnummer: 99 00 12\nAusweis mitnehmen',
    })
    const expected = modelEntry({
      kind: 'SHIPMENT',
      title: 'Paket',
      shipmentType: 'EXPECTED',
      expectedOn: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
    })
    expect(convert(expected, 'TASK')).toMatchObject({
      fromDate: '2026-12-04',
      dueDate: '2026-12-04',
    })
  })

  it('→ Besorgen: Frist wird «bis», Händler wird Laden', () => {
    expect(convert(PAKET, 'ITEM')).toMatchObject({
      neededBy: '2026-12-05',
      shops: [{ kind: 'MATCH', shopId: 'shop-zalando' }],
      note: 'Abholort: Post Bahnhof\nSendungsnummer: 99 00 12\nAusweis mitnehmen',
    })
  })

  it('→ Termin: Abholort wird Ort, Zeiten leer und rot', () => {
    const d = convert(PAKET, 'EVENT')
    expect(d).toMatchObject({
      date: '2026-12-05',
      location: 'Post Bahnhof',
      description: 'Händler: Zalando\nSendungsnummer: 99 00 12\nAusweis mitnehmen',
    })
    expect(marks(d)).toEqual(['startTime INVALID START_MISSING', 'endTime INVALID END_MISSING'])
  })

  it('neuer und mehrdeutiger Laden werden über ihren Namen bzw. die Anfrage genannt', () => {
    const entry = modelEntry({
      kind: 'SHIPMENT',
      title: 'Bohrer',
      shipmentType: 'READY',
      merchant: 'Brack',
      pickupPlace: 'Co',
    })
    expect(convert(entry, 'TASK')).toMatchObject({ description: 'Händler: Brack\nAbholort: Co' })
  })
})

describe('convertDraft: Karte ohne Art und Hinweiskarte', () => {
  const unklar = modelEntry({
    kind: 'UNKNOWN',
    title: 'Versicherung',
    fragment: 'Versicherung bis Freitag',
    unsure: ['kind'],
    dueDate: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
    places: ['Coop'],
    shipmentType: 'NONE',
  })

  it('UNTYPED → jede Art aus dem ursprünglichen Modelleintrag', () => {
    expect(convert(unklar, 'TASK')).toMatchObject({ kind: 'TASK', dueDate: '2026-12-04' })
    expect(convert(unklar, 'ITEM')).toMatchObject({
      kind: 'ITEM',
      neededBy: '2026-12-04',
      shops: [{ kind: 'MATCH', shopId: 'shop-coop' }],
    })
    expect(convert(unklar, 'EVENT')).toMatchObject({ kind: 'EVENT', date: '2026-12-04' })
    const shipment = convert(unklar, 'SHIPMENT')
    expect(shipment).toMatchObject({ kind: 'SHIPMENT', shipmentType: null })
    expect(marks(shipment)).toEqual(['shipmentType INVALID SHIPMENT_TYPE_MISSING'])
    // Die Art ist gewählt: kein «Art unsicher» mehr.
    expect(marks(convert(unklar, 'TASK'))).toEqual([])
  })

  it('alte Hinweiskarte und gleiche Art: unverändert', () => {
    const notice: DictationDraft = {
      kind: 'CHANGE_NOTICE',
      title: 'Zahnarzt verschieben',
      fragment: '',
    }
    expect(convertDraft(notice, 'TASK', { modelEntry: ZAHNARZT }, ctx)).toBe(notice)
    const termin = build(ZAHNARZT)
    expect(convertDraft(termin, 'EVENT', { modelEntry: ZAHNARZT }, ctx)).toBe(termin)
  })

  it('Duplikat-Marke wird null (Neuprüfung folgt)', () => {
    const termin = draftFromModelEntry(
      ZAHNARZT,
      context({
        candidates: [
          {
            entityKind: 'EVENT',
            entityId: 'e',
            key: 'zahnarzt',
            trackingKey: null,
            days: ['2026-12-03'],
            label: 'Termin Zahnarzt',
            createdAt: '2026-11-01T00:00:00Z',
          },
        ],
      }),
    )
    expect(termin.kind !== 'CHANGE_NOTICE' && termin.duplicate).not.toBeNull()
    expect(convertDraft(termin, 'TASK', { modelEntry: ZAHNARZT }, ctx)).toMatchObject({
      duplicate: null,
    })
  })
})

describe('switchCardKind', () => {
  const card = (entry: DictationModelEntry): DictationKindHistory & { entryId: string } => ({
    entryId: 'a',
    draft: build(entry),
    modelEntry: entry,
    previousDrafts: {},
  })

  it('zurück zur besuchten Art stellt deren Stand wieder her, auch mit Bearbeitungen', () => {
    const start = card(ZAHNARZT)
    const edited = {
      ...start,
      draft: applyDraftEdit(start.draft as DictationEventDraft, { endTime: '16:00' }, ctx),
    }
    const asTask = switchCardKind(edited, 'TASK', ctx)
    expect(asTask.draft.kind).toBe('TASK')
    expect(asTask.previousDrafts.EVENT).toEqual(edited.draft)
    const asItem = switchCardKind(asTask, 'ITEM', ctx)
    const back = switchCardKind(asItem, 'EVENT', ctx)
    expect(back.draft).toEqual(edited.draft)
    expect(back.entryId).toBe('a')
    expect(Object.keys(back.previousDrafts).sort()).toEqual(['ITEM', 'TASK'])
  })

  it('Tags gehen bei Besorgen verloren und kommen auf dem Rückweg wieder', () => {
    const start = card(STEUERN)
    const asItem = switchCardKind(start, 'ITEM', ctx)
    expect('tagIds' in asItem.draft).toBe(false)
    const back = switchCardKind(asItem, 'TASK', ctx)
    expect((back.draft as DictationTaskDraft).tagIds).toEqual(['tag-arbeit'])
  })

  it('alte Hinweiskarte und gleiche Art: unverändert', () => {
    const notice = {
      ...card(modelEntry({ kind: 'TASK', title: 'x' })),
      draft: { kind: 'CHANGE_NOTICE', title: 'x', fragment: '' } as DictationDraft,
    }
    expect(switchCardKind(notice, 'TASK', ctx)).toBe(notice)
    const termin = card(ZAHNARZT)
    expect(switchCardKind(termin, 'EVENT', ctx)).toBe(termin)
  })

  it('Karte ohne Art bekommt die Art aus dem Modelleintrag', () => {
    const unklar = card(modelEntry({ kind: 'UNKNOWN', title: 'Brot', places: ['Migros'] }))
    const asItem = switchCardKind(unklar, 'ITEM', ctx)
    expect(asItem.draft).toMatchObject({
      kind: 'ITEM',
      title: 'Brot',
      shops: [{ kind: 'MATCH', shopId: 'shop-migros' }],
    })
    expect(asItem.previousDrafts.UNTYPED?.kind).toBe('UNTYPED')
  })
})

describe('setShipmentType', () => {
  const ready = build(PAKET) as DictationShipmentDraft

  it('verschiebt das Datum: Abholfrist ↔ erwartet am ↔ aufgeben bis', () => {
    const expected = setShipmentType(ready, 'EXPECTED')
    expect(expected).toMatchObject({
      shipmentType: 'EXPECTED',
      expectedOn: '2026-12-05',
      pickupUntil: null,
      sendBy: null,
      planTask: false,
    })
    const returned = setShipmentType(expected, 'RETURN')
    expect(returned).toMatchObject({
      expectedOn: null,
      pickupUntil: null,
      sendBy: '2026-12-05',
      planTask: true, // mit Abgabeort
    })
    expect(setShipmentType(returned, 'SEND')).toMatchObject({ sendBy: '2026-12-05' })
    expect(setShipmentType(returned, 'READY')).toMatchObject({
      pickupUntil: '2026-12-05',
      sendBy: null,
      planTask: true,
    })
  })

  it('räumt «Sendungsart wählen» und richtungsfremde Marken ab', () => {
    const missing = build(
      modelEntry({
        kind: 'SHIPMENT',
        title: 'Paket',
        expectedOn: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
      }),
    ) as DictationShipmentDraft
    expect(marks(missing)).toEqual(['shipmentType INVALID SHIPMENT_TYPE_MISSING'])
    const chosen = setShipmentType(missing, 'READY')
    expect(chosen).toMatchObject({ pickupUntil: '2026-12-04', expectedOn: null })
    expect(marks(chosen)).toEqual([])

    const wrong = build(
      modelEntry({
        kind: 'SHIPMENT',
        title: 'Schuhe',
        shipmentType: 'RETURN',
        sendBy: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
        expectedOn: said('2026-12-07', 'WEEKDAY', { weekday: 1 }),
      }),
    ) as DictationShipmentDraft
    // Das verworfene richtungsfremde Datum ist nur gelb; es wandert mit dem Datum.
    expect(marks(wrong)).toEqual(['sendBy UNSURE RECALCULATED'])
    expect(marks(setShipmentType(wrong, 'SEND'))).toEqual(['sendBy UNSURE RECALCULATED'])
    // Richtungsfremd aus dem Stand (nach einem Art-Wechsel) bleibt rot und fällt mit dem Wechsel.
    const stale = validateDraft({ ...wrong, expectedOn: '2026-12-07' }) as DictationShipmentDraft
    expect(marks(stale)).toContain('expectedOn INVALID WRONG_FOR_SHIPMENT_TYPE')
    expect(marks(setShipmentType(stale, 'EXPECTED'))).not.toContain(
      'expectedOn INVALID WRONG_FOR_SHIPMENT_TYPE',
    )
  })

  it('Marken am Datum wandern mit', () => {
    const recalculated = build(
      modelEntry({
        kind: 'SHIPMENT',
        title: 'Paket',
        shipmentType: 'EXPECTED',
        expectedOn: said('2026-12-11', 'WEEKDAY', { weekday: 5 }),
      }),
    ) as DictationShipmentDraft
    expect(marks(recalculated)).toEqual(['expectedOn UNSURE RECALCULATED'])
    expect(marks(setShipmentType(recalculated, 'READY'))).toEqual([
      'pickupUntil UNSURE RECALCULATED',
    ])
  })
})

describe('Rückwege ohne Verlust', () => {
  it('jede Art hin und zurück ergibt den Ausgangsstand', () => {
    for (const entry of [ZAHNARZT, STEUERN, MILCH, PAKET]) {
      const start: DictationKindHistory = {
        draft: build(entry),
        modelEntry: entry,
        previousDrafts: {},
      }
      for (const to of ['TASK', 'EVENT', 'ITEM', 'SHIPMENT'] as const) {
        if (to === start.draft.kind) continue
        const back = switchCardKind(
          switchCardKind(start, to, ctx),
          start.draft.kind as typeof to,
          ctx,
        )
        expect(back.draft).toEqual(start.draft)
      }
    }
  })

  it('der Artikel-Entwurf behält eine Notiz unter der Höchstlänge', () => {
    const long = modelEntry({ kind: 'TASK', title: 'Lang', note: 'x'.repeat(2500) })
    const d = convert(long, 'ITEM') as DictationItemDraft
    expect(d.note).toHaveLength(2000)
    expect(marks(d)).toEqual(['note UNSURE TOO_LONG'])
  })
})
