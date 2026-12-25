import { describe, expect, it } from 'vitest'
import type {
  DictationChangeDraft,
  DictationChangeValues,
  DictationTargetCandidate,
  DictationTargetSnapshot,
} from '../contracts/dictation.js'
import { dictationModelEntrySchema } from './model-entry.js'
import {
  EMPTY_CHANGE_VALUES,
  applyChange,
  changeDraftFromModel,
  changeOpLabel,
  changeSummary,
  changeToRequest,
  chooseTarget,
  editChangeValues,
  isRedChange,
  materializeShift,
  recheckChange,
  revertRequest,
  sameTouched,
  validateChangeDraft,
} from './change.js'
import {
  convertDraft,
  restoreChangeCard,
  switchCardKind,
  type DictationKindHistory,
} from './convert.js'
import { draftFromModelEntry, initialChecked } from './draft-from-model.js'
import {
  HEUTE,
  SHARP_S,
  SHOPS,
  TAGS,
  context,
  modelEntry,
  said,
  saidTime,
} from './__fixtures__/entwurf.js'
import type { TargetCandidateInput } from './targets.js'

const ch = (partial: Partial<DictationChangeValues>): DictationChangeValues => ({
  ...EMPTY_CHANGE_VALUES,
  ...partial,
})

const physio: Extract<DictationTargetSnapshot, { kind: 'EVENT' }> = {
  kind: 'EVENT',
  title: 'Physio',
  allDay: false,
  date: '2026-12-03',
  endDate: null,
  startTime: '14:00',
  endTime: '15:00',
  location: 'Praxis',
  placeId: null,
  status: 'PLANNED',
  seriesId: null,
  deliveryWindow: false,
}
const ferien: DictationTargetSnapshot = {
  ...physio,
  title: 'Ferien',
  allDay: true,
  date: '2026-12-05',
  endDate: '2026-12-06',
  startTime: null,
  endTime: null,
}
const offerte: Extract<DictationTargetSnapshot, { kind: 'TASK' }> = {
  kind: 'TASK',
  title: 'Offerte Maler',
  fromDate: null,
  dueDate: '2026-12-04',
  estimatedMinutes: null,
  places: [],
  errand: false,
  openSteps: [],
  parent: null,
  statusCategory: 'OPEN',
}
const eier: Extract<DictationTargetSnapshot, { kind: 'ITEM' }> = {
  kind: 'ITEM',
  title: 'Eier',
  quantity: '6 Stück',
  neededBy: null,
  shops: [{ shopId: 'shop-coop', name: 'Coop' }],
  acquired: false,
}
const paket: Extract<DictationTargetSnapshot, { kind: 'SHIPMENT' }> = {
  kind: 'SHIPMENT',
  title: 'Paket Galaxus',
  shipmentType: 'EXPECTED',
  done: false,
  expectedOn: '2026-12-04',
  pickupUntil: null,
  sendBy: null,
  tracking: null,
  merchant: { shopId: 'shop-galaxus', name: 'Galaxus' },
  pickupPlace: null,
}
const ruecksendung: Extract<DictationTargetSnapshot, { kind: 'SHIPMENT' }> = {
  ...paket,
  title: 'Rücksendung Zalando',
  shipmentType: 'RETURN',
  expectedOn: null,
  sendBy: '2026-12-10',
}

const codes = (flags: Array<{ field: string; code: string }>) =>
  flags.map((f) => `${f.field} ${f.code}`)

describe('flache Form', () => {
  it('ein Eintrag ohne die neuen Felder parst und bekommt Platzhalter', () => {
    const {
      changeOp,
      targetKind,
      targetTitle,
      targetPlace,
      shiftMinutes,
      targetDate,
      targetTime,
      ...old
    } = modelEntry({ kind: 'TASK', title: 'Alt' })
    void [changeOp, targetKind, targetTitle, targetPlace, shiftMinutes, targetDate, targetTime]
    const parsed = dictationModelEntrySchema.parse(old)
    expect(parsed).toMatchObject({
      changeOp: 'NONE',
      targetKind: 'NONE',
      targetTitle: '',
      targetPlace: '',
      shiftMinutes: 0,
      targetDate: { basis: 'NONE' },
      targetTime: { basis: 'NONE' },
    })
  })

  it('fremdes Feld wird weiter abgelehnt', () => {
    expect(dictationModelEntrySchema.safeParse({ ...modelEntry({}), fremd: 1 }).success).toBe(false)
  })
})

describe('changeDraftFromModel', () => {
  const ctx = { today: HEUTE, shops: SHOPS }

  it('verschieben: Operation, Art, Suchanfrage und neue Werte', () => {
    const d = changeDraftFromModel(
      modelEntry({
        kind: 'CHANGE',
        changeOp: 'UPDATE',
        targetKind: 'EVENT',
        targetTitle: 'Physio',
        targetDate: said('2026-12-03', 'WEEKDAY', { weekday: 4 }),
        date: said('2026-12-07', 'WEEKDAY', { weekday: 1 }),
        startTime: saidTime('10:00', 'BARE'),
      }),
      ctx,
      'Die Physio am Donnerstag',
    )
    expect(d).toMatchObject({
      kind: 'CHANGE',
      op: 'UPDATE',
      targetKind: 'EVENT',
      title: 'Physio',
      query: { title: 'Physio', day: '2026-12-03', dayFlexible: true, time: null, shop: null },
      targetState: 'NONE',
    })
    expect(d.changes).toMatchObject({ date: '2026-12-07', startTime: '10:00' })
    expect(codes(d.flags)).toEqual(['target TARGET_NOT_FOUND'])
  })

  it('Operation NONE → rot «Was soll geschehen?»; PURCHASE → ITEM', () => {
    const d = changeDraftFromModel(
      modelEntry({ kind: 'CHANGE', targetKind: 'PURCHASE', targetTitle: 'Reis' }),
      ctx,
      '',
    )
    expect(d.op).toBeNull()
    expect(d.targetKind).toBe('ITEM')
    expect(codes(d.flags)).toEqual(['op OP_MISSING', 'target TARGET_NOT_FOUND'])
  })

  it('TODAY_OFFSET, NO_YEAR und Uhrzeit BARE als bisherige Angaben', () => {
    const d = changeDraftFromModel(
      modelEntry({
        kind: 'CHANGE',
        changeOp: 'UPDATE',
        targetTitle: 'Teammeeting',
        targetDate: said('2026-12-03', 'TODAY_OFFSET', { offset: 1 }),
        targetTime: saidTime('15:00', 'BARE'),
        shiftMinutes: 60,
      }),
      ctx,
      '',
    )
    expect(d.query).toMatchObject({ day: '2026-12-03', dayFlexible: false, time: '15:00' })
    expect(d.changes.shiftMinutes).toBe(60)
    const noYear = changeDraftFromModel(
      modelEntry({
        kind: 'CHANGE',
        changeOp: 'DELETE',
        targetTitle: 'Konzert',
        targetDate: said('2026-12-20', 'NO_YEAR'),
      }),
      ctx,
      '',
    )
    expect(noYear.query.day).toBe('2026-12-20')
  })

  it('am (onDate) setzt bei Aufgaben ab und bis', () => {
    const d = changeDraftFromModel(
      modelEntry({
        kind: 'CHANGE',
        changeOp: 'UPDATE',
        targetTitle: 'Steuern',
        onDate: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
      }),
      ctx,
      '',
    )
    expect(d.changes).toMatchObject({ fromDate: '2026-12-04', dueDate: '2026-12-04' })
  })

  it('Eszett wird «ss», Titel nur bei Umbenennen', () => {
    const d = changeDraftFromModel(
      modelEntry({
        kind: 'CHANGE',
        changeOp: 'UPDATE',
        title: `Gro${SHARP_S}einkauf`,
        targetTitle: `Gro${SHARP_S}einkauf`,
        quantity: '2',
      }),
      ctx,
      '',
    )
    expect(d.query.title).toBe('Grosseinkauf')
    expect(d.changes.title).toBeNull()
  })

  it('bei neuen Einträgen werden targetDate und targetTime übergangen', () => {
    const d = draftFromModelEntry(
      modelEntry({
        kind: 'EVENT',
        title: 'Zahnarzt',
        targetDate: said('2026-12-10', 'WEEKDAY', { weekday: 4 }),
        targetTime: saidTime('09:00', 'EXACT'),
      }),
      context(),
    )
    expect(d).toMatchObject({ kind: 'EVENT', date: null, startTime: null })
  })
})

describe('applyChange: Termine', () => {
  it('nur Tag: Uhrzeit und Dauer bleiben', () => {
    const r = applyChange(physio, 'UPDATE', ch({ date: '2026-12-07' }))
    expect(r.after).toMatchObject({ date: '2026-12-07', startTime: '14:00', endTime: '15:00' })
    expect(r.touched).toEqual(['timing'])
  })

  it('nur Beginn: Dauer bleibt', () => {
    const r = applyChange(physio, 'UPDATE', ch({ startTime: '10:00' }))
    expect(r.after).toMatchObject({ startTime: '10:00', endTime: '11:00' })
  })

  it('Ende über Mitternacht: Folgetag, gelb', () => {
    const r = applyChange(physio, 'UPDATE', ch({ startTime: '22:00', endTime: '01:00' }))
    expect(r.after).toMatchObject({ endDate: '2026-12-04', endTime: '01:00' })
    expect(codes(r.flags)).toEqual(['endTime NEXT_DAY'])
  })

  it('Dauer → Ende = Beginn + Dauer', () => {
    const r = applyChange(physio, 'UPDATE', ch({ durationMinutes: 90 }))
    expect(r.after).toMatchObject({ startTime: '14:00', endTime: '15:30' })
  })

  it('Verschiebung 60 und −1440', () => {
    expect(applyChange(physio, 'UPDATE', ch({ shiftMinutes: 60 })).after).toMatchObject({
      startTime: '15:00',
      endTime: '16:00',
    })
    expect(applyChange(physio, 'UPDATE', ch({ shiftMinutes: -1440 })).after).toMatchObject({
      date: '2026-12-02',
      startTime: '14:00',
    })
  })

  it('Verschiebung über die Zeitumstellung (So 28.03.2027, 02:30 gibt es nicht)', () => {
    const night = { ...physio, date: '2027-03-28', startTime: '01:30', endTime: '02:00' }
    const r = applyChange(night, 'UPDATE', ch({ shiftMinutes: 60 }))
    expect(r.after).toMatchObject({ date: '2027-03-28', startTime: '03:30' })
  })

  it('Datum und Verschiebung zugleich: das Datum gilt', () => {
    const r = applyChange(physio, 'UPDATE', ch({ date: '2026-12-08', shiftMinutes: 60 }))
    expect(r.after).toMatchObject({ date: '2026-12-08', startTime: '14:00' })
    expect(codes(r.flags)).toEqual(['date MODEL_UNSURE'])
  })

  it('ganztägig mehrtägig verschoben: Ende rückt mit', () => {
    const r = applyChange(ferien, 'UPDATE', ch({ date: '2026-12-12' }))
    expect(r.after).toMatchObject({ date: '2026-12-12', endDate: '2026-12-13' })
    const shifted = applyChange(ferien, 'UPDATE', ch({ shiftMinutes: 1500 }))
    expect(shifted.after).toMatchObject({ date: '2026-12-06' })
    expect(codes(shifted.flags)).toEqual(['date SHIFT_ROUNDED'])
  })

  it('Ort und Notiz; nichts Wirksames → rot', () => {
    const r = applyChange(
      physio,
      'UPDATE',
      ch({ location: 'Praxis am Bahnhof', noteAppend: 'Badetuch' }),
    )
    expect(r.touched).toEqual(['location', 'note'])
    expect(codes(applyChange(physio, 'UPDATE', ch({ date: '2026-12-03' })).flags)).toEqual([
      'card CHANGE_EMPTY',
    ])
  })

  it('neue Daten in der Vergangenheit: rot', () => {
    const r = applyChange(physio, 'UPDATE', ch({ date: '2026-12-01' }), { today: HEUTE })
    expect(codes(r.flags)).toEqual(['date PAST'])
  })

  it('Lieferfenster lässt sich nicht löschen', () => {
    const r = applyChange({ ...physio, deliveryWindow: true }, 'DELETE', ch({}))
    expect(codes(r.flags)).toEqual(['op DELIVERY_WINDOW'])
    expect(r.after).toBeNull()
  })
})

describe('applyChange: Aufgaben, Besorgungen, Sendungen', () => {
  it('Aufgabe «am»: nur bis gesagt → beide Tage', () => {
    const am = { ...offerte, fromDate: '2026-12-04' }
    expect(applyChange(am, 'UPDATE', ch({ dueDate: '2026-12-11' })).after).toMatchObject({
      fromDate: '2026-12-11',
      dueDate: '2026-12-11',
    })
    expect(applyChange(offerte, 'UPDATE', ch({ dueDate: '2026-12-11' })).after).toMatchObject({
      fromDate: null,
      dueDate: '2026-12-11',
    })
  })

  it('Aufgabe: ab nach bis → rot', () => {
    const r = applyChange(offerte, 'UPDATE', ch({ fromDate: '2026-12-09' }))
    expect(codes(r.flags)).toEqual(['fromDate FROM_AFTER_DUE'])
  })

  it('Aufgabe mit Uhrzeit: Zeile in der Beschreibung und Hinweis', () => {
    const r = applyChange(offerte, 'UPDATE', ch({ startTime: '09:00' }))
    expect(r.noteAppend).toBe('um 09:00')
    expect(r.hints).toEqual([{ code: 'TASK_TIME', detail: '09:00' }])
    expect(r.touched).toEqual(['note'])
  })

  it('Aufgabe: Verschiebung um Tage, nicht ganze Tage gerundet', () => {
    const r = applyChange(offerte, 'UPDATE', ch({ shiftMinutes: 2 * 1440 + 60 }))
    expect(r.after).toMatchObject({ dueDate: '2026-12-06' })
    expect(codes(r.flags)).toEqual(['dueDate SHIFT_ROUNDED'])
  })

  it('Besorgung: neuer Laden ersetzt die Liste, mehrdeutig rot', () => {
    const r = applyChange(eier, 'UPDATE', ch({ shops: [{ kind: 'NEW', newShop: 'Volg' }] }))
    expect(r.after).toMatchObject({ shops: [{ shopId: '', name: 'Volg' }] })
    const amb = applyChange(
      eier,
      'UPDATE',
      ch({ shops: [{ kind: 'AMBIGUOUS', query: 'Coop', shopIds: ['a', 'b'] }] }),
    )
    expect(codes(amb.flags)).toEqual(['shops SHOP_AMBIGUOUS'])
  })

  it('Besorgung: Datum aus einem anderen Feld → bis, gelb', () => {
    const r = applyChange(eier, 'UPDATE', ch({ date: '2026-12-05' }))
    expect(r.after).toMatchObject({ neededBy: '2026-12-05' })
    expect(codes(r.flags)).toEqual(['neededBy MODEL_UNSURE'])
  })

  it('Sendung: Frist im falschen Feld wird zugeordnet; abgeben bis bei erwartet → rot', () => {
    expect(applyChange(paket, 'UPDATE', ch({ dueDate: '2026-12-07' })).after).toMatchObject({
      expectedOn: '2026-12-07',
    })
    expect(codes(applyChange(paket, 'UPDATE', ch({ sendBy: '2026-12-07' })).flags)).toEqual([
      'sendBy WRONG_FOR_SHIPMENT_TYPE',
    ])
    expect(applyChange(ruecksendung, 'UPDATE', ch({ date: '2026-12-18' })).after).toMatchObject({
      sendBy: '2026-12-18',
    })
  })

  it('«liegt bereit» nur bei erwarteten Sendungen', () => {
    const r = applyChange(paket, 'UPDATE', ch({ ready: true, pickupUntil: '2026-12-09' }))
    expect(r.after).toMatchObject({ shipmentType: 'READY', pickupUntil: '2026-12-09' })
    expect(r.touched).toEqual(['ready', 'pickupUntil'])
    expect(codes(applyChange(ruecksendung, 'UPDATE', ch({ ready: true })).flags)).toEqual([
      'op NOT_FOR_KIND',
    ])
  })

  it('DONE je Art', () => {
    expect(applyChange(offerte, 'DONE', ch({})).after).toMatchObject({ statusCategory: 'DONE' })
    expect(applyChange(physio, 'DONE', ch({})).after).toMatchObject({ status: 'COMPLETED' })
    expect(applyChange(eier, 'DONE', ch({})).after).toMatchObject({ acquired: true })
    expect(applyChange(paket, 'DONE', ch({})).after).toMatchObject({ done: true })
  })
})

describe('sameTouched', () => {
  it('vergleicht nur die berührten Felder', () => {
    const moved = { ...physio, location: 'anders' }
    expect(sameTouched(physio, moved, ['timing'])).toBe(true)
    expect(sameTouched(physio, moved, ['location'])).toBe(false)
    expect(sameTouched(physio, { ...physio, status: 'COMPLETED' }, ['status'])).toBe(false)
  })
})

describe('changeToRequest und revertRequest', () => {
  it('Aufgabenfrist als Beginn des Tages (nicht exklusiv)', () => {
    const r = changeToRequest(offerte, 'UPDATE', ch({ dueDate: '2026-12-11' }))
    expect(r.ok && r.action).toMatchObject({
      kind: 'TASK',
      op: 'UPDATE',
      update: { earliestStartAt: null, latestEndAt: '2026-12-10T23:00:00.000Z' },
    })
  })

  it('Termin über resolveWallClock', () => {
    const r = changeToRequest(physio, 'UPDATE', ch({ date: '2026-12-07', startTime: '10:00' }))
    expect(r.ok && r.action).toMatchObject({
      kind: 'EVENT',
      update: {
        isAllDay: false,
        startsAt: '2026-12-07T09:00:00.000Z',
        endsAt: '2026-12-07T10:00:00.000Z',
      },
    })
  })

  it('Läden mit neuem Laden', () => {
    const r = changeToRequest(eier, 'UPDATE', ch({ shops: [{ kind: 'NEW', newShop: 'Volg' }] }))
    expect(r.ok && r.action).toMatchObject({ update: { shops: [{ newShop: 'Volg' }] } })
  })

  it('rote Marke hält zurück', () => {
    const r = changeToRequest(physio, 'UPDATE', ch({ date: '2026-12-03' }))
    expect(r).toMatchObject({ ok: false, issues: [{ path: 'card' }] })
  })

  it('revertRequest setzt die berührten Felder zurück', () => {
    expect(revertRequest(physio, ['timing', 'note'])).toMatchObject({
      kind: 'EVENT',
      update: { startsAt: '2026-12-03T13:00:00.000Z', endsAt: '2026-12-03T14:00:00.000Z' },
      noteAppend: null,
    })
    expect(revertRequest(eier, ['shops'])).toMatchObject({
      update: { shops: [{ shopId: 'shop-coop' }] },
    })
  })
})

describe('Anzeige', () => {
  it('changeSummary: Verschieben in einer Zeile, Inhalt je Feld', () => {
    const moved = applyChange(physio, 'UPDATE', ch({ date: '2026-12-07', startTime: '10:00' }))
    expect(changeSummary(physio, 'UPDATE', moved, HEUTE)).toEqual([
      { label: null, from: 'Do 03.12., 14:00–15:00', to: 'Mo 07.12., 10:00–11:00' },
    ])
    const sameDay = applyChange(physio, 'UPDATE', ch({ startTime: '15:00' }))
    expect(changeSummary(physio, 'UPDATE', sameDay, HEUTE)).toEqual([
      { label: null, from: 'Do 03.12., 14:00–15:00', to: '15:00–16:00' },
    ])
    // Nur die Verknüpfung ändert sich: die Zeile sagt es (Paket D1).
    const frei = { ...physio, location: 'Physio Zentrum', placeId: null }
    const linked = applyChange(frei, 'UPDATE', ch({ location: 'Physio Zentrum', placeId: 'p1' }))
    expect(changeSummary(frei, 'UPDATE', linked, HEUTE)).toEqual([
      { label: 'Ort', from: 'Physio Zentrum (freier Ort)', to: 'Physio Zentrum (aus der Liste)' },
    ])
    const qty = applyChange(eier, 'UPDATE', ch({ quantity: '12 Stück', noteAppend: 'Bio' }))
    expect(changeSummary(eier, 'UPDATE', qty, HEUTE)).toEqual([
      { label: 'Menge', from: '6 Stück', to: '12 Stück' },
      { label: 'Notiz', from: '', to: '+ «Bio»' },
    ])
    expect(changeSummary(physio, 'DELETE', applyChange(physio, 'DELETE', ch({})), HEUTE)).toEqual([
      { label: null, from: '', to: 'in den Papierkorb (30 Tage wiederherstellbar)' },
    ])
    const serie = { ...physio, seriesId: 's1' }
    expect(changeSummary(serie, 'DELETE', applyChange(serie, 'DELETE', ch({})), HEUTE)).toEqual([
      {
        label: null,
        from: '',
        to: 'fällt aus (nur dieser Termin der Serie; 24 Stunden über «Rückgängig» zurückholbar)',
      },
    ])
    expect(changeSummary(eier, 'DONE', applyChange(eier, 'DONE', ch({})), HEUTE)).toEqual([
      { label: null, from: 'offen', to: 'gekauft' },
    ])
  })

  it('changeOpLabel: alle Wörter', () => {
    expect(changeOpLabel('UPDATE', physio, ['timing'])).toBe('Verschieben')
    expect(changeOpLabel('UPDATE', physio, ['location'])).toBe('Ändern')
    expect(changeOpLabel('DONE', offerte)).toBe('Erledigt')
    expect(changeOpLabel('DONE', physio)).toBe('Durchgeführt')
    expect(changeOpLabel('DONE', eier)).toBe('Gekauft')
    expect(changeOpLabel('DONE', { ...paket, shipmentType: 'READY' })).toBe('Abgeholt')
    expect(changeOpLabel('DONE', paket)).toBe('Erhalten')
    expect(changeOpLabel('DONE', ruecksendung)).toBe('Abgegeben')
    expect(changeOpLabel('DELETE', offerte)).toBe('Löschen')
    expect(changeOpLabel('DELETE', physio)).toBe('Absagen')
  })
})

function card(
  before: DictationTargetSnapshot,
  op: DictationChangeDraft['op'],
  changes = ch({}),
): DictationChangeDraft {
  const candidate: DictationTargetCandidate = {
    entityKind: before.kind,
    entityId: 'id-1',
    label: before.title,
    score: 1,
    before,
  }
  return validateChangeDraft({
    kind: 'CHANGE',
    title: before.title,
    fragment: '',
    flags: [],
    hints: [],
    duplicate: null,
    op,
    targetKind: before.kind,
    query: { title: before.title, day: null, dayFlexible: false, time: null, shop: null },
    candidates: [candidate],
    targetState: 'FOUND',
    targetId: 'id-1',
    changes,
  })
}

describe('Karte: Haken, Wahl, Neuprüfung', () => {
  it('initialChecked: FOUND und AMBIGUOUS ja, NONE nein', () => {
    const found = card(physio, 'DELETE')
    expect(initialChecked(found)).toBe(true)
    expect(initialChecked({ ...found, targetState: 'AMBIGUOUS', targetId: null })).toBe(true)
    expect(initialChecked({ ...found, targetState: 'NONE', candidates: [], targetId: null })).toBe(
      false,
    )
  })

  it('mehrdeutig: rot bis gewählt', () => {
    const amb = validateChangeDraft({
      ...card(physio, 'DELETE'),
      targetState: 'AMBIGUOUS',
      targetId: null,
    })
    expect(codes(amb.flags)).toEqual(['target TARGET_CHOOSE'])
    expect(chooseTarget(amb, 'id-1').flags).toEqual([])
  })

  it('Serienvorkommen: grauer Hinweis', () => {
    const d = card({ ...physio, seriesId: 's1' }, 'DELETE')
    expect(d.hints).toEqual([{ code: 'SERIES_ONLY_THIS', detail: null }])
  })

  it('recheckChange: gleich → nichts; anders → gelb und Haken weg; weg → rot', () => {
    const d = card(physio, 'UPDATE', ch({ date: '2026-12-07' }))
    const same = recheckChange(d, {
      candidates: d.candidates,
      targetState: 'FOUND',
      targetId: 'id-1',
      targetGone: false,
    })
    expect(same.lostCheck).toBe(false)
    expect(same.draft.flags).toEqual([])
    const moved = recheckChange(d, {
      candidates: [
        { ...d.candidates[0]!, before: { ...physio, startTime: '16:00', endTime: '17:00' } },
      ],
      targetState: 'FOUND',
      targetId: 'id-1',
      targetGone: false,
    })
    expect(moved.lostCheck).toBe(true)
    expect(codes(moved.draft.flags)).toEqual(['target TARGET_CHANGED'])
    const gone = recheckChange(d, {
      candidates: [],
      targetState: 'NONE',
      targetId: null,
      targetGone: true,
    })
    expect(gone.draft.targetId).toBeNull()
    expect(codes(gone.draft.flags)).toEqual(['target TARGET_GONE'])
  })

  it('recheckChange ohne Wahl ersetzt die Kandidaten, wählt aber nie selbst', () => {
    const none = {
      ...card(physio, 'DELETE'),
      candidates: [],
      targetState: 'NONE' as const,
      targetId: null,
    }
    const r = recheckChange(none, {
      candidates: card(physio, 'DELETE').candidates,
      targetState: 'FOUND',
      targetId: 'id-1',
      targetGone: false,
    })
    expect(r.draft.targetId).toBeNull()
    expect(r.draft.targetState).toBe('AMBIGUOUS')
    expect(r.draft.candidates).toHaveLength(1)
    expect(codes(r.draft.flags)).toContain('target TARGET_CHOOSE')
  })

  it('PAST bei alten Karten', () => {
    const d = card(physio, 'UPDATE', ch({ date: '2026-12-07' }))
    expect(codes(validateChangeDraft(d, { today: '2026-12-08' }).flags)).toEqual(['date PAST'])
  })

  it('Bearbeiten: Verschiebung wird konkret, Wert gleich «vorher» fällt weg', () => {
    const d = card(physio, 'UPDATE', ch({ shiftMinutes: 60 }))
    expect(materializeShift(physio, d.changes)).toMatchObject({
      shiftMinutes: null,
      startTime: '15:00',
      endTime: '16:00',
    })
    const edited = editChangeValues(d, { location: 'Praxis' })
    expect(edited.location).toBeNull()
    expect(edited.startTime).toBe('15:00')
  })

  const edit = (d: DictationChangeDraft, ...patches: Partial<DictationChangeValues>[]) =>
    patches.reduce((draft, patch) => ({ ...draft, changes: editChangeValues(draft, patch) }), d)
  const afterOf = (d: DictationChangeDraft) =>
    applyChange(d.candidates[0]!.before, 'UPDATE', d.changes).after

  it('Bearbeiten: Das Ende gleich «vorher» gilt, statt der alten Dauer', () => {
    const party = { ...physio, startTime: '20:00', endTime: '21:30' }
    const said = card(party, 'UPDATE', ch({ startTime: '07:00' }))
    expect(afterOf(said)).toMatchObject({ startTime: '07:00', endTime: '08:30' })
    expect(afterOf(edit(said, { endTime: '21:30' }))).toMatchObject({
      startTime: '07:00',
      endTime: '21:30',
    })
    // Auch wenn der Beginn erst danach wechselt.
    const later = card(party, 'UPDATE', ch({ endTime: '22:00' }))
    expect(afterOf(edit(later, { endTime: '21:30' }, { startTime: '19:00' }))).toMatchObject({
      startTime: '19:00',
      endTime: '21:30',
    })
    // Alles wie vorher: keine Änderung. Geleert: wieder die alte Dauer.
    expect(afterOf(edit(later, { endTime: '21:30' }))).toEqual(party)
    expect(afterOf(edit(said, { endTime: '21:30' }, { endTime: null }))).toMatchObject({
      endTime: '08:30',
    })
  })

  it('Bearbeiten: Ende gleich «vorher» nach «eine Stunde später»', () => {
    const d = edit(card(physio, 'UPDATE', ch({ shiftMinutes: 30 })), { endTime: physio.endTime })
    expect(afterOf(d)).toMatchObject({ startTime: '14:30', endTime: physio.endTime })
  })

  it('Ein mehrtägiger Termin behält seine Tage, wenn nur das Ende wechselt', () => {
    const course = {
      ...physio,
      date: '2026-12-14',
      endDate: '2026-12-16',
      startTime: '10:00',
      endTime: '16:00',
    }
    const moved = card(course, 'UPDATE', ch({ date: '2026-12-21', startTime: '08:00' }))
    expect(afterOf(edit(moved, { endTime: '16:00' }))).toMatchObject({
      date: '2026-12-21',
      endDate: '2026-12-23',
      endTime: '16:00',
    })
    // Über Nacht ist nicht mehrtägig: 23:00 liegt am selben Abend.
    const night = {
      ...physio,
      endDate: '2026-12-08',
      date: '2026-12-07',
      startTime: '20:00',
      endTime: '02:00',
    }
    expect(afterOf(edit(card(night, 'UPDATE', ch({})), { endTime: '23:00' }))).toMatchObject({
      endDate: null,
      endTime: '23:00',
    })
  })

  it('Nur Diktiertes bleibt: Tag, Beginn und Ende gesagt ergibt einen einzigen Tag', () => {
    const course = { ...physio, date: '2026-12-14', endDate: '2026-12-16', endTime: '16:00' }
    const said = card(
      course,
      'UPDATE',
      ch({ date: '2026-12-21', startTime: '08:00', endTime: '12:00' }),
    )
    expect(afterOf(said)).toMatchObject({ date: '2026-12-21', endDate: null, endTime: '12:00' })
    // Gesagte Dauer hat ihn schon verkürzt: Ein getipptes Ende dehnt ihn nicht wieder.
    const short = card(course, 'UPDATE', ch({ startTime: '08:00', durationMinutes: 120 }))
    expect(afterOf(edit(short, { endTime: '11:00' }))).toMatchObject({
      date: '2026-12-14',
      endDate: null,
      endTime: '11:00',
    })
  })

  it('Bearbeiten nach «eine Stunde später» über Mitternacht', () => {
    const late = { ...physio, date: '2026-12-28', startTime: '22:00', endTime: '23:30' }
    const d = card(late, 'UPDATE', ch({ shiftMinutes: 60 }))
    expect(afterOf(d)).toMatchObject({ endDate: '2026-12-29', endTime: '00:30' })
    expect(afterOf(edit(d, { endTime: '23:30' }))).toMatchObject({
      date: '2026-12-28',
      endDate: null,
      endTime: '23:30',
    })
    // Der Tag nimmt das Enddatum mit, in beide Richtungen.
    for (const [date, endDate] of [
      ['2026-12-30', '2026-12-31'],
      ['2026-12-20', '2026-12-21'],
    ] as const) {
      expect(afterOf(edit(d, { date }))).toMatchObject({ date, endDate, endTime: '00:30' })
    }
  })

  it('Bearbeiten: Werte gleich «vorher» gelten auch, wo sonst ein anderer einspringt', () => {
    const day = '2026-12-10'
    const both = { ...offerte, fromDate: day, dueDate: day }
    const due = card(both, 'UPDATE', ch({ dueDate: '2026-12-14' }))
    expect(afterOf(due)).toMatchObject({ fromDate: '2026-12-14', dueDate: '2026-12-14' })
    expect(afterOf(edit(due, { fromDate: day }))).toMatchObject({
      fromDate: day,
      dueDate: '2026-12-14',
    })
    // Erst «bis» zurück, dann «ab»: Das eben getippte «bis» bleibt.
    expect(afterOf(edit(due, { dueDate: day }, { fromDate: '2026-12-08' }))).toMatchObject({
      fromDate: '2026-12-08',
      dueDate: day,
    })
    const other = card(physio, 'UPDATE', ch({ dueDate: '2026-12-20' }))
    expect(afterOf(edit(other, { date: physio.date }))).toMatchObject({ date: physio.date })
  })
})

describe('stattdessen neu anlegen', () => {
  const entry = modelEntry({
    kind: 'CHANGE',
    changeOp: 'UPDATE',
    targetKind: 'EVENT',
    targetTitle: 'Zahnarzt',
    title: '',
    targetDate: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
    targetTime: saidTime('15:00', 'BARE'),
  })
  const ctx = { today: HEUTE, shops: SHOPS, tags: TAGS }

  it('CHANGE → Termin mit Titel, Tag und Beginn; zurück zur Änderung', () => {
    const change = draftFromModelEntry(entry, context())
    const converted = convertDraft(change, 'EVENT', { modelEntry: entry }, ctx)
    expect(converted).toMatchObject({
      kind: 'EVENT',
      title: 'Zahnarzt',
      date: '2026-12-04',
      startTime: '15:00',
    })
    const cardState: DictationKindHistory = { draft: change, modelEntry: entry, previousDrafts: {} }
    const asEvent = switchCardKind(cardState, 'EVENT', ctx)
    expect(asEvent.draft.kind).toBe('EVENT')
    expect(asEvent.previousDrafts.CHANGE?.kind).toBe('CHANGE')
    expect(restoreChangeCard(asEvent, ctx).draft.kind).toBe('CHANGE')
  })

  it('Suche im Kontext: Kandidaten mit vorher', () => {
    const target: TargetCandidateInput = {
      entityKind: 'EVENT',
      entityId: 'e1',
      label: 'Termin Zahnarzt, Fr 04.12., 15:00',
      snapshot: {
        ...physio,
        title: 'Zahnarzt',
        date: '2026-12-04',
        startTime: '15:00',
        endTime: '16:00',
      },
      days: ['2026-12-04'],
      startTime: '15:00',
      shops: [],
      seriesId: null,
      startsAt: '2026-12-04T14:00:00.000Z',
      createdAt: '2026-11-01T00:00:00.000Z',
    }
    const d = draftFromModelEntry(
      { ...entry, date: said('2026-12-07', 'WEEKDAY', { weekday: 1 }) },
      context({ targets: [target] }),
    ) as DictationChangeDraft
    expect(d).toMatchObject({ targetState: 'FOUND', targetId: 'e1' })
    expect(d.flags.filter((f) => f.level === 'INVALID')).toEqual([])
  })
})

describe('ganztägig bekommt eine Uhrzeit', () => {
  const draft = (over: Partial<DictationChangeDraft> = {}) =>
    validateChangeDraft(
      {
        ...changeDraftFromModel(
          modelEntry({ kind: 'CHANGE', changeOp: 'UPDATE', targetTitle: 'Ferien' }),
          { today: HEUTE, shops: SHOPS },
          '',
        ),
        candidates: [
          { entityKind: 'EVENT', entityId: 'x', label: 'Termin Ferien', score: 1, before: ferien },
        ],
        targetState: 'FOUND',
        targetId: 'x',
        changes: ch({ startTime: '14:00' }),
        ...over,
      },
      { today: HEUTE },
    )

  it('ohne Ende: rot «Ende fehlt», nie eine Stunde angenommen', () => {
    const applied = applyChange(ferien, 'UPDATE', ch({ startTime: '14:00' }))
    expect(applied.after).toMatchObject({
      allDay: false,
      date: '2026-12-05',
      endDate: null,
      startTime: '14:00',
      endTime: null,
    })
    expect(codes(applied.flags)).toEqual(['endTime END_MISSING'])
    expect(changeSummary(ferien, 'UPDATE', applied, HEUTE)).toEqual([
      { label: null, from: 'Sa 05.12. – So 06.12.', to: 'Sa 05.12., ab 14:00' },
    ])
    expect(changeToRequest(ferien, 'UPDATE', ch({ startTime: '14:00' }))).toEqual({
      ok: false,
      issues: [{ path: 'endTime', message: 'Ende fehlt' }],
    })
    expect(isRedChange(draft())).toBe(true)
  })

  it('mit Ende oder Dauer bereit', () => {
    for (const end of [{ endTime: '15:30' }, { durationMinutes: 90 }]) {
      const ready = draft({ changes: ch({ startTime: '14:00', ...end }) })
      expect(ready.flags).toEqual([])
      expect(isRedChange(ready)).toBe(false)
    }
  })

  it('ein älterer Entwurf mit «eine Stunde angenommen» verliert die Marke', () => {
    const old = draft({
      flags: [
        {
          field: 'endTime',
          level: 'UNSURE',
          code: 'RECALCULATED',
          detail: 'eine Stunde angenommen',
        },
      ],
    })
    expect(codes(old.flags)).toEqual(['endTime END_MISSING'])
  })
})
