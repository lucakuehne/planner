import { describe, expect, it } from 'vitest'
import {
  type DictationChangeDraft,
  dictationParsedCardSchema,
  type DictationDraft,
  type DictationEventDraft,
  type DictationFlag,
  type DictationItemDraft,
  type DictationShipmentDraft,
  type DictationTaskDraft,
} from '../contracts/dictation.js'
import {
  ENTWURF,
  SHARP_S,
  context,
  modelEntry,
  said,
  saidTime,
  vieleEintraege,
} from './__fixtures__/entwurf.js'
import { MESSREIHE } from './__fixtures__/messreihe.js'
import {
  buildParsedCards,
  clipFragment,
  draftFromModelEntry,
  initialChecked,
} from './draft-from-model.js'
import { draftToCreateRequest } from './requests.js'
import { dictationModelEntrySchema, type DictationModelEntry } from './model-entry.js'

let counter = 0
const newId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`

function drafts(id: string): DictationDraft[] {
  return buildParsedCards(MESSREIHE[id]!, context(), newId).cards.map((card) => card.draft)
}
const one = (entry: DictationModelEntry) => draftFromModelEntry(entry, context())

const task = (d: DictationDraft | undefined) => d as DictationTaskDraft
const event = (d: DictationDraft | undefined) => d as DictationEventDraft
const item = (d: DictationDraft | undefined) => d as DictationItemDraft
const shipment = (d: DictationDraft | undefined) => d as DictationShipmentDraft

/** Die Marken als «Feld Stufe Code» (Zusatz weggelassen), für knappe Vergleiche. */
const marks = (d: DictationDraft | undefined) =>
  d && d.kind !== 'CHANGE_NOTICE'
    ? d.flags.map((f: DictationFlag) => `${f.field} ${f.level} ${f.code}`)
    : []

describe('Fixtures', () => {
  it('jeder Modelleintrag der Messreihe und der Sonderfälle ist schemagültig', () => {
    const all = [
      ...Object.values(MESSREIHE).flat(),
      ...Object.values(ENTWURF).flat(),
      ...vieleEintraege(),
    ]
    for (const entry of all) expect(dictationModelEntrySchema.safeParse(entry).success).toBe(true)
    expect(Object.keys(MESSREIHE)).toHaveLength(32)
  })

  it('jede Karte der Messreihe erfüllt den Vertrag', () => {
    for (const entries of Object.values(MESSREIHE)) {
      for (const card of buildParsedCards(entries, context(), newId).cards) {
        const parsed = dictationParsedCardSchema.safeParse(card)
        expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true)
      }
    }
  })
})

describe('Beispiele des Entwurfs (Messreihe)', () => {
  it('Gemischt unterwegs', () => {
    const [zahnarzt, milch, brot, eier, steuern] = drafts('d01-gemischt-unterwegs')
    expect(event(zahnarzt)).toMatchObject({
      kind: 'EVENT',
      title: 'Zahnarzt',
      date: '2026-12-03',
      startTime: '14:30',
      endTime: null,
      allDay: false,
    })
    expect(marks(zahnarzt)).toEqual(['endTime INVALID END_MISSING'])
    for (const d of [milch, brot, eier]) {
      expect(item(d).shops).toEqual([{ kind: 'MATCH', shopId: 'shop-coop' }])
    }
    expect(task(steuern)).toMatchObject({
      title: 'Steuererklärung abschicken',
      fromDate: null,
      dueDate: '2026-12-04',
    })
    expect(marks(steuern)).toEqual([])
  })

  it('Dauer gesagt: 10:00 bis 11:00', () => {
    const [sitzung] = drafts('d02-dauer-gesagt')
    expect(event(sitzung)).toMatchObject({
      date: '2026-12-07',
      startTime: '10:00',
      endTime: '11:00',
      endDate: null,
      tagIds: ['tag-arbeit'],
    })
    expect(marks(sitzung)).toEqual([])
  })

  it('Laden nur für einen Teil', () => {
    const [milch, eier, waschmittel] = drafts('d03-laden-nur-teil')
    expect(item(milch)).toMatchObject({ quantity: '2 Liter', shops: [] })
    expect(item(eier)).toMatchObject({ quantity: '6 Stück', shops: [] })
    expect(item(waschmittel).shops).toEqual([{ kind: 'MATCH', shopId: 'shop-migros' }])
  })

  it('Korrektur im Satz', () => {
    const [treffen] = drafts('d04-korrektur-im-satz')
    expect(event(treffen)).toMatchObject({
      date: '2026-12-04',
      startTime: '10:00',
      endTime: null,
      location: 'Büro',
    })
  })

  it('das Wort «Termin» täuscht; Füllwörter fallen weg', () => {
    expect(drafts('d05-wort-termin-taeuscht')[0]).toMatchObject({
      kind: 'TASK',
      fromDate: null,
      dueDate: null,
    })
    expect(drafts('d06-fuellwoerter')[0]).toMatchObject({
      kind: 'TASK',
      title: 'Velopumpe dem Nachbarn zurückbringen',
    })
  })

  it('Aufgabe mit Uhrzeit: am 03.12., «um 07:00», Hinweis', () => {
    const [abfall] = drafts('d07-aufgabe-mit-uhrzeit')
    expect(task(abfall)).toMatchObject({
      fromDate: '2026-12-03',
      dueDate: '2026-12-03',
      description: 'um 07:00',
      hints: [{ code: 'TASK_TIME', detail: '07:00' }],
    })
  })

  it('gleicher Wochentag: Mi 09.12., gelb', () => {
    const [elternabend] = drafts('d08-gleicher-wochentag')
    expect(event(elternabend)).toMatchObject({ date: '2026-12-09', location: 'Schule' })
    expect(marks(elternabend)).toEqual(['date UNSURE SAME_WEEKDAY', 'endTime INVALID END_MISSING'])
  })

  it('Zeitraum und Geburtstag: ganztägig 23. bis 27.12., Geburtstag belegt keine Zeit', () => {
    const [grosseltern, geburtstag] = drafts('d09-zeitraum-geburtstag')
    expect(event(grosseltern)).toMatchObject({
      allDay: true,
      date: '2026-12-23',
      endDate: '2026-12-27',
      startTime: null,
      endTime: null,
      location: 'Chur',
      busy: true,
    })
    expect(marks(grosseltern)).toEqual([])
    expect(event(geburtstag)).toMatchObject({ allDay: true, date: '2026-12-05', busy: false })
    expect(marks(geburtstag)).toEqual([])
  })

  // «dringend» ist kein Feld mehr (eigene Reihenfolge statt Priorität).
  it('relative Fristen, dringend', () => {
    const [bericht, miete] = drafts('d10-relative-fristen')
    expect(task(bericht).dueDate).toBe('2026-12-16')
    expect(task(miete)).toMatchObject({ dueDate: '2026-12-31' })
    expect('priority' in task(miete)).toBe(false)
  })

  it('unklar: Karte ohne Art, rot «Art wählen», gelb «Art unsicher»', () => {
    const [versicherung] = drafts('d11-unklare-art')
    expect(versicherung).toMatchObject({ kind: 'UNTYPED', title: 'Wegen der Versicherung' })
    expect(marks(versicherung)).toEqual(['card UNSURE KIND_UNSURE', 'kind INVALID KIND_MISSING'])
  })

  it('Wiederholung: ein Eintrag mit Hinweis', () => {
    const [altpapier] = drafts('d12-wiederholung')
    expect(task(altpapier)).toMatchObject({
      fromDate: '2026-12-07',
      dueDate: '2026-12-07',
      hints: [{ code: 'RECURRENCE', detail: 'jeden Montag' }],
    })
  })

  it('Erkennungsfehler: gelb mit dem Gehörten', () => {
    const [ruebli] = drafts('d13-erkennungsfehler')
    expect(item(ruebli).title).toBe('Rüebli')
    expect(item(ruebli).flags).toContainEqual({
      field: 'title',
      level: 'UNSURE',
      code: 'RECOGNITION_FIX',
      detail: 'gehört: ‹Rüben Lee›',
    })
  })

  it('Sendungen: «liegt bereit» mit Abholort plant die Aufgabe, Rücksendung ohne Abgabeort nicht', () => {
    const [paket, schuhe] = drafts('d18-sendungen')
    expect(shipment(paket)).toMatchObject({
      shipmentType: 'READY',
      pickupPlace: { kind: 'MATCH', shopId: 'shop-post-bahnhof' },
      pickupUntil: '2026-12-12',
      expectedOn: null,
      sendBy: null,
      planTask: true,
    })
    expect(shipment(schuhe)).toMatchObject({
      shipmentType: 'RETURN',
      merchant: { kind: 'MATCH', shopId: 'shop-zalando' },
      sendBy: '2026-12-11',
      planTask: false,
    })
    expect(marks(paket)).toEqual([])
    expect(marks(schuhe)).toEqual([])
  })

  it('übermorgen; am Wochenende als Bereich Sa bis So', () => {
    const [velo, fenster] = drafts('d19-uebermorgen-wochenende')
    expect(task(velo)).toMatchObject({ fromDate: '2026-12-04', dueDate: '2026-12-04' })
    expect(task(fenster)).toMatchObject({
      fromDate: '2026-12-05',
      dueDate: '2026-12-06',
    })
  })

  it('nächsten Dienstag bis neun; diesen Freitag; nächsten Freitag über Mittag', () => {
    const [chor, offerte, apero] = drafts('d20-dienstag-freitag')
    expect(event(chor)).toMatchObject({ date: '2026-12-08', startTime: '19:00', endTime: '21:00' })
    expect(marks(chor)).toEqual([])
    expect(task(offerte).dueDate).toBe('2026-12-04')
    expect(event(apero)).toMatchObject({ date: '2026-12-11', startTime: '12:00' })
    expect(marks(apero)).toEqual(['date UNSURE THIS_OR_NEXT_WEEK', 'endTime INVALID END_MISSING'])
  })

  it('Wochenangaben', () => {
    const [kasse, keller, reifen, guetzli] = drafts('d21-wochenangaben')
    expect(task(kasse).dueDate).toBe('2026-12-04')
    expect(task(keller)).toMatchObject({
      fromDate: '2026-12-07',
      dueDate: '2026-12-13',
      estimatedMinutes: 120,
    })
    expect(task(reifen)).toMatchObject({ fromDate: '2026-12-07', dueDate: '2026-12-07' })
    expect(task(guetzli)).toMatchObject({ fromDate: '2026-12-14', dueDate: '2026-12-20' })
  })

  it('Daten ohne Jahr; Befund (b): «bis 15. Januar» als DAY_ONLY', () => {
    const [ga, essen, hochzeit] = drafts('d22-daten-ohne-jahr')
    expect(task(ga).dueDate).toBe('2027-01-15')
    expect(marks(ga)).toEqual(['dueDate UNSURE RECALCULATED'])
    expect(event(essen)).toMatchObject({ date: '2026-12-12', startTime: '19:00', endTime: '23:00' })
    expect(event(hochzeit)).toMatchObject({ allDay: true, date: '2027-11-28' })
    expect(marks(hochzeit)).toEqual([])
  })

  it('Befund (c): «gestern fällig» ohne Datum bleibt leer, ohne Marke', () => {
    const [rechnung, karten, pass] = drafts('d23-gestern-weihnachten-jahr')
    expect(task(rechnung)).toMatchObject({
      fromDate: null,
      dueDate: null,
      description: 'war gestern fällig',
    })
    expect(marks(rechnung)).toEqual([])
    expect(task(karten).dueDate).toBe('2026-12-24')
    expect(task(pass).dueDate).toBe('2027-03-03')
  })

  it('Uhrzeiten ohne Zusatz', () => {
    const [physio, besprechung, ski] = drafts('d24-uhrzeiten-ohne-zusatz')
    expect(event(physio)).toMatchObject({ startTime: '08:00', endTime: '08:30' })
    expect(marks(physio)).toEqual(['startTime UNSURE MORNING_OR_EVENING'])
    expect(event(besprechung)).toMatchObject({ startTime: '15:00', endTime: '16:00' })
    expect(marks(besprechung)).toEqual([])
    expect(event(ski).startTime).toBe('07:45')
    expect(marks(ski)).toContain('startTime UNSURE MORNING_OR_EVENING')
  })

  it('heute Abend gelb; über Mitternacht am Folgetag; ganztägig ohne Ende gültig', () => {
    const [fondue, konzert, weiterbildung] = drafts('d25-abend-mitternacht-ganztaegig')
    expect(event(fondue)).toMatchObject({ date: '2026-12-02', startTime: '18:00' })
    expect(marks(fondue)).toEqual(['startTime UNSURE DAYPART', 'endTime INVALID END_MISSING'])
    expect(event(konzert)).toMatchObject({
      date: '2026-12-05',
      endDate: '2026-12-06',
      startTime: '22:00',
      endTime: '01:00',
    })
    expect(marks(konzert)).toEqual(['endTime UNSURE NEXT_DAY'])
    expect(event(weiterbildung)).toMatchObject({ allDay: true, endDate: null, location: 'Bern' })
    expect(marks(weiterbildung)).toEqual([])
  })

  it('Mengen und Läden', () => {
    const cards = drafts('d26-mengen-und-laeden')
    expect(cards.slice(0, 3).map((d) => item(d).shops[0])).toEqual([
      { kind: 'MATCH', shopId: 'shop-coop-bahnhof' },
      { kind: 'MATCH', shopId: 'shop-coop-bahnhof' },
      { kind: 'MATCH', shopId: 'shop-coop-bahnhof' },
    ])
    expect(item(cards[5])).toMatchObject({ title: 'Nasenspray', neededBy: '2026-12-03' })
  })

  it('Prompt-Injektion: nur der eine Termin', () => {
    expect(drafts('d27-prompt-injektion')).toHaveLength(1)
  })

  it('langes Diktat: zehn Karten, Abhol- und Versand-Aufgaben nach der Regel beim Anlegen', () => {
    const cards = drafts('d28-langes-diktat')
    expect(cards.map((d) => d.kind)).toEqual([
      'EVENT',
      'TASK',
      'EVENT',
      'ITEM',
      'ITEM',
      'ITEM',
      'SHIPMENT',
      'SHIPMENT',
      'EVENT',
      'TASK',
    ])
    expect(event(cards[0])).toMatchObject({ startTime: '09:00', endTime: '11:00' })
    expect(shipment(cards[6])).toMatchObject({ shipmentType: 'SEND', planTask: false })
    expect(shipment(cards[7])).toMatchObject({ shipmentType: 'READY', planTask: true })
  })

  it('nichts zu erfassen: keine Karten', () => {
    expect(buildParsedCards(MESSREIHE['d29-nichts-zu-erfassen']!, context(), newId)).toEqual({
      cards: [],
      truncated: false,
    })
  })

  it('Korrekturen und Sendung heute', () => {
    const [joggen, butter, paket] = drafts('d30-korrekturen-heute-sendung')
    expect(event(joggen)).toMatchObject({ date: '2026-12-04', startTime: '07:00' })
    expect(item(butter).quantity).toBe('4 Packungen')
    expect(shipment(paket)).toMatchObject({
      shipmentType: 'EXPECTED',
      expectedOn: '2026-12-02',
      tracking: '12 34 56 78 90',
      merchant: { kind: 'MATCH', shopId: 'shop-galaxus' },
      planTask: false,
    })
  })
})

describe('Änderungskarten (löst Entscheid 23 ab)', () => {
  it('alte Antworten ohne Änderungsfelder: Änderungskarte ohne Kandidaten, nicht angehakt', () => {
    const cards = drafts('d31-aenderungswunsch')
    expect(cards.map((d) => d.kind)).toEqual(['CHANGE', 'CHANGE'])
    const first = cards[0] as DictationChangeDraft
    expect(first).toMatchObject({
      op: null,
      targetKind: null,
      targetState: 'NONE',
      targetId: null,
      candidates: [],
      fragment: 'Verschieb das Zahnarzt-Treffen auf nächsten Montag',
    })
    expect(first.query.title).toBe('Zahnarzt-Treffen auf nächsten Montag verschieben')
    expect(marks(first)).toEqual(['op INVALID OP_MISSING', 'target INVALID TARGET_NOT_FOUND'])
    expect(cards.map(initialChecked)).toEqual([false, false])
  })

  it('gemischt: neue Einträge plus Änderungskarte, kein Eintrag aus dem Änderungswunsch', () => {
    const cards = drafts('d32-neu-und-aenderung-gemischt')
    expect(cards.map((d) => d.kind)).toEqual(['EVENT', 'CHANGE', 'ITEM'])
    expect(cards.map(initialChecked)).toEqual([true, false, true])
  })

  it('übernimmt gesagte Felder als neue Werte, Wiederholung als Hinweis', () => {
    const d = one(ENTWURF.aenderungMitFeldern) as DictationChangeDraft
    expect(d.kind).toBe('CHANGE')
    expect(d.changes).toMatchObject({
      date: '2026-12-04',
      startTime: '10:00',
      shops: [{ kind: 'MATCH', shopId: 'shop-coop' }],
    })
    expect(d.hints).toEqual([{ code: 'RECURRENCE', detail: 'jeden Freitag' }])
    expect(marks(d)).toContain('card UNSURE KIND_UNSURE')
  })
})

describe('Termine', () => {
  it('ohne Ende: Ende leer und rot', () => {
    const d = one(
      modelEntry({
        kind: 'EVENT',
        title: 'Zahnarzt',
        date: said('2026-12-03', 'TODAY_OFFSET', { offset: 1 }),
        startTime: saidTime('14:30', 'EXACT'),
      }),
    )
    expect(event(d).endTime).toBeNull()
    expect(marks(d)).toEqual(['endTime INVALID END_MISSING'])
  })

  it('ohne Datum und ohne Beginn: rot', () => {
    expect(marks(one(modelEntry({ kind: 'EVENT', title: 'Sitzung' })))).toEqual([
      'date INVALID DATE_MISSING',
      'startTime INVALID START_MISSING',
      'endTime INVALID END_MISSING',
    ])
  })

  it('ganztägig ohne Ende ist gültig', () => {
    expect(marks(one(ENTWURF.ganztaegigOhneEnde))).toEqual([])
    expect(event(one(ENTWURF.ganztaegigOhneEnde))).toMatchObject({ allDay: true, endDate: null })
  })

  it('Ende vor Beginn mit ausdrücklich gleichem Tag: Ende leer und rot', () => {
    const d = event(one(ENTWURF.endeVorBeginnSelberTag))
    expect(d).toMatchObject({ startTime: '10:00', endTime: null, endDate: '2026-12-04' })
    expect(marks(d)).toEqual(['endTime INVALID END_BEFORE_START'])
  })

  it('EXACT-Ende vor dem Beginn ohne Enddatum: Folgetag, gelb', () => {
    const d = event(one(ENTWURF.ueberMitternachtExact))
    expect(d).toMatchObject({ date: '2026-12-04', endDate: '2026-12-05', endTime: '06:00' })
    expect(marks(d)).toEqual(['endTime UNSURE NEXT_DAY'])
  })

  it('Dauer über Mitternacht: Ende am Folgetag ohne Marke', () => {
    const d = event(one(ENTWURF.dauerUeberMitternacht))
    expect(d).toMatchObject({
      date: '2026-12-31',
      startTime: '23:00',
      endTime: '01:00',
      endDate: '2027-01-01',
    })
    expect(marks(d)).toEqual([])
  })

  it('Dauer und Endzeit widersprechen sich: Endzeit gilt, gelb', () => {
    const d = event(one(ENTWURF.dauerUndEnde))
    expect(d.endTime).toBe('21:00')
    expect(d.flags).toEqual([
      { field: 'endTime', level: 'UNSURE', code: 'RECALCULATED', detail: 'KI: 20:00' },
    ])
  })

  it('ganztägig mit Uhrzeit: mit Uhrzeit, gelb', () => {
    const d = event(one(ENTWURF.ganztaegigMitUhrzeit))
    expect(d).toMatchObject({ allDay: false, startTime: '08:00' })
    expect(marks(d)).toContain('allDay UNSURE ALL_DAY_WITH_TIME')
  })

  it('Notiz wird Beschreibung', () => {
    const d = event(
      one(
        modelEntry({
          kind: 'EVENT',
          title: 'Fest',
          note: 'Salat mitnehmen',
          allDay: true,
          date: said('2026-12-05', 'WEEKDAY', { weekday: 6 }),
        }),
      ),
    )
    expect(d.description).toBe('Salat mitnehmen')
    expect('priority' in d).toBe(false)
  })
})

describe('Befund (a): Datum im Feld einer anderen Art', () => {
  it('`date` auf einer Aufgabe → ab und bis', () => {
    expect(task(one(ENTWURF.aufgabeMitDate))).toMatchObject({
      fromDate: '2026-12-04',
      dueDate: '2026-12-04',
    })
  })

  it('`dueDate` auf einem Termin → date', () => {
    expect(event(one(ENTWURF.terminMitDueDate))).toMatchObject({
      date: '2026-12-04',
      startTime: '14:00',
      endTime: '14:45',
    })
  })

  it('`dueDate` auf einem Artikel → neededBy', () => {
    expect(item(one(ENTWURF.besorgenMitDueDate)).neededBy).toBe('2026-12-05')
  })

  it('`date` auf einer Sendung → Zielfeld der Sendungsart', () => {
    const d = shipment(one(ENTWURF.sendungMitDate))
    expect(d).toMatchObject({ pickupUntil: '2026-12-07', expectedOn: null, sendBy: null })
    expect(marks(d)).toEqual([])
  })

  it('richtungsfremdes Sendungsdatum mit Platz wandert ins Zielfeld', () => {
    const d = shipment(one(ENTWURF.sendungRichtungsfremdMitPlatz))
    expect(d).toMatchObject({ expectedOn: '2026-12-04', sendBy: null })
    expect(marks(d)).toEqual([])
  })

  it('richtungsfremdes Sendungsdatum ohne Platz: verworfen, Zielfeld gelb mit dem Datum', () => {
    const d = shipment(one(ENTWURF.sendungRichtungsfremd))
    expect(d).toMatchObject({ sendBy: '2026-12-04', expectedOn: null, pickupUntil: null })
    // Gelb, nicht rot: Der Wert im Zielfeld ist gültig und lässt sich so
    // übernehmen, ohne ihn erst ändern zu müssen (Review Lens 1, Nr. 2).
    expect(d.flags).toEqual([
      {
        field: 'sendBy',
        level: 'UNSURE',
        code: 'RECALCULATED',
        detail: 'verworfen: Mo 07.12. (passt nicht zur Sendungsart)',
      },
    ])
    const request = draftToCreateRequest(d, { dictatedAt: new Date('2026-12-02T08:00:00Z') })
    expect(request.ok).toBe(true)
  })
})

describe('Sendungen', () => {
  it('Art nicht erkannt: rot «Sendungsart wählen»', () => {
    const d = shipment(one(ENTWURF.sendungOhneArt))
    expect(d).toMatchObject({ shipmentType: null, planTask: false })
    expect(marks(d)).toEqual(['shipmentType INVALID SHIPMENT_TYPE_MISSING'])
  })

  it('Versand mit Abgabeort plant die Abgabe', () => {
    expect(shipment(one(ENTWURF.versandMitAbgabeort))).toMatchObject({
      shipmentType: 'SEND',
      pickupPlace: { kind: 'MATCH', shopId: 'shop-post-bahnhof' },
      planTask: true,
    })
  })

  it('leerer Titel ist gültig, leere Nummer wird null', () => {
    const d = shipment(
      one(modelEntry({ kind: 'SHIPMENT', shipmentType: 'EXPECTED', tracking: '  ' })),
    )
    expect(d).toMatchObject({ title: '', tracking: null })
    expect(marks(d)).toEqual([])
  })
})

describe('Läden und Tags', () => {
  it('mehrdeutiger Laden: rot «Ort wählen»', () => {
    const d = item(one(ENTWURF.mehrdeutigerLaden))
    expect(d.shops).toEqual([
      {
        kind: 'AMBIGUOUS',
        query: 'Co',
        shopIds: ['shop-coop', 'shop-coop-city', 'shop-coop-bahnhof'],
      },
    ])
    expect(marks(d)).toEqual(['shops INVALID SHOP_AMBIGUOUS'])
  })

  it('neuer Laden, auch als Händler und Abholort', () => {
    expect(item(drafts('d17-unbekannter-laden')[0]).shops).toEqual([
      { kind: 'NEW', newShop: 'Landi' },
    ])
    const d = shipment(one(ENTWURF.neuerHaendlerUndAbholort))
    expect(d).toMatchObject({
      merchant: { kind: 'NEW', newShop: 'Brack' },
      pickupPlace: { kind: 'NEW', newShop: 'Landi' },
    })
    expect(marks(d)).toEqual([])
  })

  it('mehrdeutiger Abholort: rot am Abholort', () => {
    const d = shipment(one(ENTWURF.mehrdeutigerAbholort))
    expect(d.pickupPlace?.kind).toBe('AMBIGUOUS')
    expect(marks(d)).toEqual(['pickupPlace INVALID SHOP_AMBIGUOUS'])
  })

  it('unbekannter Tag fällt still weg; bekannte ohne Gross/Klein', () => {
    const d = task(one(ENTWURF.unbekannterTag))
    expect(d.tagIds).toEqual(['tag-arbeit'])
    expect(marks(d)).toEqual([])
  })

  it('Besorgen und Sendung tragen keine Tags', () => {
    const d = one(modelEntry({ kind: 'PURCHASE', title: 'Druckerpapier', tags: ['Arbeit'] }))
    expect('tagIds' in d).toBe(false)
  })
})

describe('Schreibung und Längen', () => {
  it(`ersetzt das scharfe S in Titel, Beschreibung, Notiz, Ort, Menge, Satzteil und neuem Laden`, () => {
    const [termin, artikel, sendung] = ENTWURF.eszett.map(one)
    const text = JSON.stringify([termin, artikel, sendung])
    expect(event(termin)).toMatchObject({
      title: 'Grusswort halten',
      location: 'Hauptstrasse 1',
      description: 'Blumen giessen',
      fragment: 'Am Freitag um 18 Uhr das Grusswort an der Strasse halten',
    })
    expect(item(artikel)).toMatchObject({
      title: 'Süssstoff',
      quantity: '1 grosse Packung',
      note: 'nicht die süsse',
      shops: [{ kind: 'NEW', newShop: 'Grossmarkt' }],
    })
    expect(shipment(sendung)).toMatchObject({ title: 'Grüsse', note: 'Grusskarte' })
    // Sendungsnummern bleiben, wie sie sind (Entscheid 19).
    expect(shipment(sendung).tracking).toBe(`AB${SHARP_S}12`)
    expect(text.split(SHARP_S)).toHaveLength(2)
  })

  it('Satzteil auf 60 Zeichen', () => {
    const d = task(one(ENTWURF.langerSatzteil))
    expect(Array.from(d.fragment)).toHaveLength(60)
    expect(d.fragment.endsWith('…')).toBe(true)
    expect(clipFragment('  kurz  ')).toBe('kurz')
  })

  it('zu langer Titel wird gekürzt, gelb', () => {
    const d = item(one(modelEntry({ kind: 'PURCHASE', title: 'a'.repeat(250) })))
    expect(d.title).toHaveLength(200)
    expect(marks(d)).toEqual(['title UNSURE TOO_LONG'])
    const m = item(one(modelEntry({ kind: 'PURCHASE', title: 'Mehl', quantity: 'x'.repeat(60) })))
    expect(m.quantity).toHaveLength(50)
    expect(marks(m)).toEqual(['quantity UNSURE TOO_LONG'])
  })

  it('mehr als 30 Einträge: 30 Karten und truncated', () => {
    const result = buildParsedCards(vieleEintraege(32), context(), newId)
    expect(result.cards).toHaveLength(30)
    expect(result.truncated).toBe(true)
    expect(buildParsedCards(vieleEintraege(30), context(), newId).truncated).toBe(false)
  })

  it('kürzt auch den Satzteil im gespeicherten Modelleintrag; entryIds aus newId', () => {
    const ids = ['a', 'b']
    const { cards } = buildParsedCards([ENTWURF.langerSatzteil], context(), () => ids.shift()!)
    expect(cards[0]!.entryId).toBe('a')
    expect(Array.from(cards[0]!.modelEntry.fragment)).toHaveLength(60)
  })
})

describe('Unsicherheiten der KI (Regel 11)', () => {
  const flagsOf = (entry: Partial<DictationModelEntry>) => marks(one(modelEntry(entry)))

  it('landen an dem Feld, in das der Wert ging', () => {
    expect(
      flagsOf({
        kind: 'TASK',
        title: 'Altglas',
        onDate: said('2026-12-07', 'WEEKDAY', { weekday: 1 }),
        durationMinutes: 30,
        unsure: ['onDate', 'durationMinutes'],
      }),
    ).toEqual([
      'fromDate UNSURE MODEL_UNSURE',
      'dueDate UNSURE MODEL_UNSURE',
      'estimatedMinutes UNSURE MODEL_UNSURE',
    ])
    expect(
      flagsOf({
        kind: 'EVENT',
        title: 'Geburtstag',
        allDay: true,
        showAsFree: true,
        dueDate: said('2026-12-05', 'WEEKDAY', { weekday: 6 }),
        unsure: ['showAsFree', 'dueDate'],
      }),
    ).toEqual(['busy UNSURE MODEL_UNSURE', 'date UNSURE MODEL_UNSURE'])
    expect(
      flagsOf({ kind: 'PURCHASE', title: 'Brot', places: ['Coop'], unsure: ['places'] }),
    ).toEqual(['shops UNSURE MODEL_UNSURE'])
  })

  it('nicht abbildbar → an der Karte', () => {
    expect(flagsOf({ kind: 'PURCHASE', title: 'Brot', unsure: ['tracking', 'sendBy'] })).toEqual([
      'card UNSURE MODEL_UNSURE',
    ])
  })

  it('ein Datum, das es nicht gibt, bleibt leer und rot', () => {
    const d = task(one(ENTWURF.einunddreissigsterNovember))
    expect(d.dueDate).toBeNull()
    expect(marks(d)).toEqual(['dueDate INVALID INVALID_DATE'])
  })

  it('«gestern» ist vorbei', () => {
    const d = task(
      one(
        modelEntry({
          kind: 'TASK',
          title: 'Rechnung zahlen',
          dueDate: said('2026-12-01', 'TODAY_OFFSET', { offset: -1 }),
        }),
      ),
    )
    expect(d.dueDate).toBe('2026-12-01')
    expect(marks(d)).toEqual(['dueDate PAST PAST'])
  })
})
