import { describe, expect, it } from 'vitest'
import type {
  DictationDraft,
  DictationEventDraft,
  DictationFlag,
  DictationItemDraft,
  DictationShipmentDraft,
  DictationTaskDraft,
} from '../contracts/dictation.js'
import { HEUTE, SHOPS, TAGS, context, modelEntry, said, saidTime } from './__fixtures__/entwurf.js'
import { convertDraft, switchCardKind } from './convert.js'
import { resolveModelDate } from './dates.js'
import { draftFromModelEntry } from './draft-from-model.js'
import { duplicateKey, trackingKey } from './duplicates.js'
import { applyDraftEdit, validateDraft } from './recheck.js'
import { draftToCreateRequest } from './requests.js'

/**
 * Regressionstests zu den Befunden der Reviews von Stufe 1 (02.12.2026).
 * «Heute» ist Mi 02.12.2026.
 */

const marks = (d: DictationDraft) =>
  d.kind === 'CHANGE_NOTICE' ? [] : d.flags.map((f) => `${f.field} ${f.level} ${f.code}`)
const build = (partial: Parameters<typeof modelEntry>[0], today = HEUTE) =>
  draftFromModelEntry(modelEntry(partial), context({ today }))
const editCtx = { today: HEUTE, shops: SHOPS }
const base = { fragment: '', flags: [] as DictationFlag[], hints: [], duplicate: null }

function eventDraft(extra: Partial<DictationEventDraft> = {}): DictationEventDraft {
  return {
    kind: 'EVENT',
    title: 'Party',
    ...base,
    allDay: false,
    date: '2026-12-03',
    endDate: '2026-12-04',
    startTime: '22:00',
    endTime: '01:00',
    location: null,
    placeId: null,
    description: null,
    busy: true,
    tagIds: [],
    ...extra,
  }
}

describe('Lens 1, Nr. 1: «bis»/«ab» mit Wochenende oder nächster Woche', () => {
  it('«bis am Wochenende» (nur dueDate): spätestens Sonntag, kein erfundener Beginn', () => {
    const d = build({
      title: 'Rasen mähen',
      dueDate: said('2026-12-06', 'WEEKEND'),
    }) as DictationTaskDraft
    expect(d).toMatchObject({ fromDate: null, dueDate: '2026-12-06' })
  })

  it('«bis nächste Woche» (nur dueDate): Sonntag jener Woche, ohne Beginn', () => {
    const d = build({
      title: 'Offerte schreiben',
      dueDate: said('2026-12-13', 'NEXT_WEEK', { offset: 1 }),
    }) as DictationTaskDraft
    expect(d).toMatchObject({ fromDate: null, dueDate: '2026-12-13' })
  })

  it('«ab nächster Woche» (nur fromDate): Montag, keine erfundene Frist', () => {
    const d = build({
      title: 'Joggen',
      fromDate: said('2026-12-07', 'NEXT_WEEK', { offset: 1 }),
    }) as DictationTaskDraft
    expect(d).toMatchObject({ fromDate: '2026-12-07', dueDate: null })
  })

  it('«am Wochenende» als «am» (onDate) ergibt weiterhin den ganzen Bereich', () => {
    const d = build({
      title: 'Fenster putzen',
      onDate: said('2026-12-05', 'WEEKEND'),
    }) as DictationTaskDraft
    expect(d).toMatchObject({ fromDate: '2026-12-05', dueDate: '2026-12-06' })
  })

  it('beide Felder gesagt (wie die KI es laut Prompt tut): Sa bis So', () => {
    const d = build({
      title: 'Fenster putzen',
      fromDate: said('2026-12-05', 'WEEKEND'),
      dueDate: said('2026-12-06', 'WEEKEND'),
    }) as DictationTaskDraft
    expect(d).toMatchObject({ fromDate: '2026-12-05', dueDate: '2026-12-06' })
  })
})

describe('Lens 1, Nr. 2: verworfenes richtungsfremdes Sendungsdatum', () => {
  it('gelb am gültigen Zielfeld; die Karte lässt sich ohne Umweg übernehmen', () => {
    const d = build({
      kind: 'SHIPMENT',
      title: 'Schuhe zurückschicken',
      shipmentType: 'RETURN',
      sendBy: said('2026-12-11', 'WEEK_END', { offset: 1 }),
      expectedOn: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
    }) as DictationShipmentDraft
    expect(d.sendBy).toBe('2026-12-11')
    expect(marks(d)).toEqual(['sendBy UNSURE RECALCULATED'])
    expect(d.flags[0]!.detail).toContain('Fr 04.12.')
    expect(draftToCreateRequest(d, { dictatedAt: new Date('2026-12-02T08:00:00Z') }).ok).toBe(true)
  })
})

describe('Lens 1, Nr. 4: abgeleitetes Folgetag-Ende beim Bearbeiten', () => {
  it('Ende auf 23:30 korrigiert: derselbe Tag, kein 25-Stunden-Termin', () => {
    const start = eventDraft({
      flags: [{ field: 'endTime', level: 'UNSURE', code: 'NEXT_DAY', detail: null }],
    })
    const edited = applyDraftEdit(start, { endTime: '23:30' }, editCtx)
    expect(edited).toMatchObject({ date: '2026-12-03', endDate: null, endTime: '23:30' })
    expect(marks(edited)).toEqual([])
  })

  it('Tag verschoben: das Ende wandert mit und bleibt am Folgetag', () => {
    const start = eventDraft({
      flags: [{ field: 'endTime', level: 'UNSURE', code: 'NEXT_DAY', detail: null }],
    })
    const moved = applyDraftEdit(start, { date: '2026-12-10' }, editCtx)
    expect(moved).toMatchObject({ date: '2026-12-10', endDate: '2026-12-11' })
    expect(marks(moved)).toEqual(['endTime UNSURE NEXT_DAY'])
  })

  it('Ende aus einer Dauer über Mitternacht (ohne Marke) rechnet ebenso mit', () => {
    const edited = applyDraftEdit(eventDraft(), { startTime: '20:00', endTime: '21:00' }, editCtx)
    expect(edited).toMatchObject({ endDate: null })
    const later = applyDraftEdit(eventDraft(), { endTime: '02:00' }, editCtx)
    expect(later).toMatchObject({ endDate: '2026-12-04', endTime: '02:00' })
    expect(marks(later)).toEqual(['endTime UNSURE NEXT_DAY'])
  })

  it('ein ausdrücklich gesetztes Enddatum gilt; ein echtes mehrtägiges Ende bleibt', () => {
    const explicit = applyDraftEdit(
      eventDraft(),
      { endTime: '23:30', endDate: '2026-12-05' },
      editCtx,
    )
    expect(explicit.endDate).toBe('2026-12-05')
    const multiDay = eventDraft({ endDate: '2026-12-04', startTime: '10:00', endTime: '12:00' })
    expect(applyDraftEdit(multiDay, { startTime: '09:00' }, editCtx).endDate).toBe('2026-12-04')
  })
})

describe('Lens 1, Nr. 5: Uhrzeit einer Aufgabe', () => {
  it('«morgen um acht» bleibt gelb «morgens oder abends?» an der Beschreibung', () => {
    const d = build({
      title: 'Abfall rausstellen',
      onDate: said('2026-12-03', 'TODAY_OFFSET', { offset: 1 }),
      startTime: saidTime('08:00', 'BARE'),
    }) as DictationTaskDraft
    expect(d.description).toBe('um 08:00')
    expect(marks(d)).toContain('description UNSURE MORNING_OR_EVENING')
  })
})

describe('Lens 1, Nr. 6: Ende eines Zeitraums ohne Jahr ab dem Beginn', () => {
  it('Termin «Ferien vom 1. bis 5. Dezember» am 02.12.: beide im nächsten Dezember', () => {
    const d = build({
      kind: 'EVENT',
      title: 'Ferien',
      allDay: true,
      date: said('2027-12-01', 'NO_YEAR'),
      endDate: said('2026-12-05', 'NO_YEAR'),
    }) as DictationEventDraft
    expect(d).toMatchObject({ date: '2027-12-01', endDate: '2027-12-05' })
    expect(marks(d)).toEqual([])
  })

  it('Aufgabe «ab 1. bis 15. Dezember»: kein «ab liegt nach bis»', () => {
    const d = build({
      title: 'Adventskalender',
      fromDate: said('2027-12-01', 'NO_YEAR'),
      dueDate: said('2026-12-15', 'NO_YEAR'),
    }) as DictationTaskDraft
    expect(d).toMatchObject({ fromDate: '2027-12-01', dueDate: '2027-12-15' })
    expect(marks(d)).toEqual([])
  })

  it('ohne Beginn zählt das Ende wie bisher ab heute', () => {
    const d = build({ title: 'Steuern', dueDate: said('2026-12-15', 'NO_YEAR') })
    expect((d as DictationTaskDraft).dueDate).toBe('2026-12-15')
  })
})

describe('Lens 1, Nr. 7: Zeitumstellung', () => {
  it('So 28.03.2027 02:30 bis 03:00: Ende vor dem Beginn, schon auf der Karte rot', () => {
    const d = validateDraft(
      eventDraft({ date: '2027-03-28', endDate: null, startTime: '02:30', endTime: '03:00' }),
    )
    expect(marks(d)).toEqual(['endTime INVALID END_BEFORE_START'])
  })

  it('ein gewöhnlicher Tag und die Herbst-Umstellung bleiben ohne Marke', () => {
    expect(
      marks(validateDraft(eventDraft({ endDate: null, startTime: '10:00', endTime: '11:00' }))),
    ).toEqual([])
    expect(
      marks(
        validateDraft(
          eventDraft({ date: '2027-10-31', endDate: null, startTime: '01:30', endTime: '04:00' }),
        ),
      ),
    ).toEqual([])
  })
})

describe('Lens 1, Nr. 8 und 12: Wochentag 0, übersprungener Monat', () => {
  it('ungültiger Wochentag mit vergangenem Wert der KI: gleich rot', () => {
    const resolved = resolveModelDate(
      { value: '2026-11-30', basis: 'WEEKDAY', weekday: 0, offset: 0 },
      'end',
      HEUTE,
    )
    expect(resolved.date).toBe('2026-11-30')
    expect(resolved.marks.map((m) => m.code)).toEqual(['RECALCULATED', 'PAST'])
  })

  it('«am 30.» am 31.01.2027 überspringt den Februar: gelb', () => {
    const resolved = resolveModelDate(
      { value: '2027-03-30', basis: 'DAY_ONLY', weekday: 0, offset: 0 },
      'start',
      '2027-01-31',
    )
    expect(resolved.date).toBe('2027-03-30')
    expect(resolved.marks.map((m) => m.code)).toEqual(['RECALCULATED'])
    // Der Normalfall bleibt ohne Marke.
    expect(
      resolveModelDate(
        { value: '2026-12-18', basis: 'DAY_ONLY', weekday: 0, offset: 0 },
        'start',
        HEUTE,
      ).marks,
    ).toEqual([])
  })
})

describe('Lens 3, Nr. 3 und Lens 1, Nr. 3: Art wählen bei einer Karte ohne Art', () => {
  const entry = modelEntry({
    kind: 'UNKNOWN',
    title: 'Versicherung',
    dueDate: said('2026-12-03', 'TODAY_OFFSET', { offset: 1 }),
  })
  const ctx = { today: HEUTE, shops: SHOPS, tags: TAGS }

  it('ein von Hand korrigierter Titel bleibt', () => {
    const untyped = draftFromModelEntry(entry, context())
    const edited = validateDraft({ ...untyped, title: 'Versicherung kündigen' })
    const asTask = convertDraft(edited, 'TASK', { modelEntry: entry }, ctx)
    expect(asTask.kind === 'TASK' && asTask.title).toBe('Versicherung kündigen')
  })

  it('ohne Korrektur kommt der Titel aus dem Modelleintrag', () => {
    const untyped = draftFromModelEntry(entry, context())
    const asTask = convertDraft(untyped, 'TASK', { modelEntry: entry }, ctx)
    expect(asTask.kind === 'TASK' && asTask.title).toBe('Versicherung')
  })

  it('«morgen» zählt ab dem Tag des Diktats, den der Aufrufer übergibt', () => {
    const untyped = draftFromModelEntry(entry, context())
    const asTask = convertDraft(untyped, 'TASK', { modelEntry: entry }, { ...ctx, today: HEUTE })
    expect(asTask.kind === 'TASK' && asTask.dueDate).toBe('2026-12-03')
  })
})

describe('Lens 1, Nr. 9 und Lens 3, Nr. 5: Art-Wechsel ohne stillen Verlust', () => {
  const ctx = { today: HEUTE, shops: SHOPS, tags: TAGS }

  it('Rückweg behält einen in der Zwischenart geänderten Titel', () => {
    const termin = build({
      kind: 'EVENT',
      title: 'Zahnarzt',
      date: said('2026-12-03', 'TODAY_OFFSET', { offset: 1 }),
      startTime: saidTime('14:30', 'EXACT'),
      endTime: saidTime('15:30', 'EXACT'),
    })
    const card = { draft: termin, modelEntry: modelEntry({}), previousDrafts: {} }
    const asTask = switchCardKind(card, 'TASK', ctx)
    const renamed = {
      ...asTask,
      draft: applyDraftEdit(
        asTask.draft as DictationTaskDraft,
        { title: 'Zahnarzt anrufen' },
        editCtx,
      ),
    }
    const back = switchCardKind(renamed, 'EVENT', ctx)
    expect(back.draft).toMatchObject({
      kind: 'EVENT',
      title: 'Zahnarzt anrufen',
      startTime: '14:30',
      endTime: '15:30',
    })
  })

  it('Besorgen → Sendung: weitere Läden kommen in die Notiz', () => {
    const item: DictationItemDraft = {
      kind: 'ITEM',
      title: 'Druckerpatrone',
      ...base,
      quantity: null,
      note: null,
      neededBy: null,
      shops: [
        { kind: 'MATCH', shopId: 'shop-galaxus' },
        { kind: 'NEW', newShop: 'Interdiscount' },
      ],
      relist: false,
    }
    const shipment = convertDraft(item, 'SHIPMENT', { modelEntry: modelEntry({}) }, ctx)
    expect(shipment).toMatchObject({
      merchant: { kind: 'MATCH', shopId: 'shop-galaxus' },
      note: 'Weiterer Ort: Interdiscount',
    })
  })

  it('Termin über mehrere Tage → Sendung bzw. Besorgen: das Ende als Zeile', () => {
    const ferien = eventDraft({
      allDay: true,
      startTime: null,
      endTime: null,
      date: '2026-12-05',
      endDate: '2026-12-06',
    })
    const shipment = convertDraft(ferien, 'SHIPMENT', { modelEntry: modelEntry({}) }, ctx)
    expect(shipment).toMatchObject({ expectedOn: '2026-12-05', note: 'Bis: So 06.12.' })
    const item = convertDraft(ferien, 'ITEM', { modelEntry: modelEntry({}) }, ctx)
    expect(item).toMatchObject({ neededBy: '2026-12-05', note: 'Bis: So 06.12.' })
  })

  it('Aufgabe ab/bis → Sendung: der früheste Tag als Zeile', () => {
    const task: DictationTaskDraft = {
      kind: 'TASK',
      title: 'Paket',
      ...base,
      description: null,
      fromDate: '2026-12-07',
      dueDate: '2026-12-13',
      estimatedMinutes: null,
      places: [],
      steps: [],
      stepAfter: [],
      template: null,
      errands: [],
      tagIds: [],
    }
    const shipment = convertDraft(task, 'SHIPMENT', { modelEntry: modelEntry({}) }, ctx)
    expect(shipment).toMatchObject({ pickupUntil: '2026-12-13', note: 'Ab: Mo 07.12.' })
  })

  it('Sendung mit Frist und «erwartet» → Aufgabe: «erwartet» als Zeile', () => {
    const shipment: DictationShipmentDraft = {
      kind: 'SHIPMENT',
      title: 'Paket',
      ...base,
      shipmentType: 'READY',
      merchant: null,
      pickupPlace: null,
      expectedOn: '2026-12-03',
      pickupUntil: '2026-12-10',
      sendBy: null,
      tracking: null,
      note: null,
      planTask: true,
    }
    const task = convertDraft(shipment, 'TASK', { modelEntry: modelEntry({}) }, ctx)
    expect(task).toMatchObject({ dueDate: '2026-12-10', description: 'Erwartet: Do 03.12.' })
  })
})

describe('Lens 1, Nr. 10: Unicode-Normalform', () => {
  it('ein zerlegtes «ü» (u + U+0308) ergibt denselben Schlüssel', () => {
    const decomposed = 'Rüebli'
    expect(duplicateKey(decomposed)).toBe(duplicateKey('Rüebli'))
    expect(trackingKey('ÄB 1')).toBe(trackingKey('ÄB1'))
  })
})
