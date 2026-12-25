import type { DictationDraftContext } from '../draft-from-model.js'
import type { DictationModelEntry } from '../model-entry.js'

/**
 * Von Hand geschriebene Modelleinträge (flache Form) zu den Beispielen und
 * Sonderfällen aus `docs/entwurf-diktat.md` und `docs/spec-diktat.md` (7.1).
 * Alle Diktate sind erfunden. «Heute» ist Mi 02.12.2026.
 *
 * `modelEntry` ergänzt die Platzhalter, die die KI für nicht Gesagtes liefert
 * (`''`, `0`, `NONE`, `false`, `[]`), damit ein Fall nur nennt, was zählt.
 */

type DateInput = DictationModelEntry['dueDate']
type TimeInput = DictationModelEntry['startTime']

const NO_DATE: DateInput = { value: '', basis: 'NONE', weekday: 0, offset: 0 }
const NO_TIME: TimeInput = { value: '', basis: 'NONE' }

export function modelEntry(partial: Partial<DictationModelEntry>): DictationModelEntry {
  return {
    kind: 'TASK',
    title: '',
    fragment: '',
    unsure: [],
    recognitionFixes: [],
    tags: [],
    note: '',
    recurrence: '',
    dueDate: NO_DATE,
    onDate: NO_DATE,
    fromDate: NO_DATE,
    date: NO_DATE,
    endDate: NO_DATE,
    startTime: NO_TIME,
    endTime: NO_TIME,
    durationMinutes: 0,
    allDay: false,
    showAsFree: false,
    location: '',
    quantity: '',
    places: [],
    neededBy: NO_DATE,
    shipmentType: 'NONE',
    merchant: '',
    pickupPlace: '',
    tracking: '',
    expectedOn: NO_DATE,
    pickupUntil: NO_DATE,
    sendBy: NO_DATE,
    changeOp: 'NONE',
    targetKind: 'NONE',
    targetTitle: '',
    targetPlace: '',
    removePlaces: [],
    steps: [],
    stepsInOrder: false,
    stepWaits: [],
    shiftMinutes: 0,
    targetDate: NO_DATE,
    targetTime: NO_TIME,
    ...partial,
  }
}

/** Ein Datum, wie die KI es liefert. */
export function said(
  value: string,
  basis: DateInput['basis'],
  extra: { weekday?: number; offset?: number } = {},
): DateInput {
  return { value, basis, weekday: extra.weekday ?? 0, offset: extra.offset ?? 0 }
}

/** Eine Uhrzeit, wie die KI sie liefert. */
export function saidTime(value: string, basis: TimeInput['basis']): TimeInput {
  return { value, basis }
}

/** Mi 02.12.2026, der Tag aller Fälle. */
export const HEUTE = '2026-12-02'

/** Läden und Tags wie in der Messreihe (Befund B-6), mit festen Kennungen. */
export const SHOPS = [
  { id: 'shop-coop', name: 'Coop' },
  { id: 'shop-migros', name: 'Migros' },
  { id: 'shop-coop-city', name: 'Coop City' },
  { id: 'shop-coop-bahnhof', name: 'Coop Bahnhof' },
  { id: 'shop-post-bahnhof', name: 'Post Bahnhof' },
  { id: 'shop-galaxus', name: 'Galaxus' },
  { id: 'shop-zalando', name: 'Zalando' },
  { id: 'shop-apotheke', name: 'Apotheke' },
]

export const TAGS = [
  { id: 'tag-arbeit', name: 'Arbeit' },
  { id: 'tag-familie', name: 'Familie' },
  { id: 'tag-haus', name: 'Haus' },
]

/** Kontext ohne bestehende Einträge. */
export function context(extra: Partial<DictationDraftContext> = {}): DictationDraftContext {
  return { today: HEUTE, shops: SHOPS, tags: TAGS, candidates: [], acquiredItemNames: [], ...extra }
}

/** Das scharfe S, nur über seinen Zeichencode (Schweizer Schreibung im Quelltext). */
export const SHARP_S = String.fromCharCode(0xdf)

/**
 * Sonderfälle, die die Messreihe nicht abdeckt oder die ein Befund verlangt.
 * Schlüssel = was der Fall zeigt.
 */
export const ENTWURF = {
  /** Ganztägig ohne Ende: gültig. */
  ganztaegigOhneEnde: modelEntry({
    kind: 'EVENT',
    title: 'Weiterbildung',
    fragment: 'Am Donnerstag ganztägig Weiterbildung',
    allDay: true,
    date: said('2026-12-03', 'WEEKDAY', { weekday: 4 }),
  }),
  /** «um 10 bis 9 Uhr», ausdrücklich am selben Tag: Ende leer und rot. */
  endeVorBeginnSelberTag: modelEntry({
    kind: 'EVENT',
    title: 'Sitzung',
    fragment: 'Am Freitag von 10 bis 9 Uhr Sitzung',
    date: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
    endDate: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
    startTime: saidTime('10:00', 'EXACT'),
    endTime: saidTime('09:00', 'EXACT'),
  }),
  /** EXACT-Ende vor dem Beginn ohne Enddatum: Folgetag, gelb. */
  ueberMitternachtExact: modelEntry({
    kind: 'EVENT',
    title: 'Nachtschicht',
    fragment: 'Am Freitag Nachtschicht von 22 Uhr bis 6 Uhr',
    date: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
    startTime: saidTime('22:00', 'EXACT'),
    endTime: saidTime('06:00', 'EXACT'),
  }),
  /** Dauer über Mitternacht: Ende am Folgetag, ohne Marke. */
  dauerUeberMitternacht: modelEntry({
    kind: 'EVENT',
    title: 'Silvesterparty',
    fragment: 'Am 31. um 23 Uhr zwei Stunden Silvesterparty',
    date: said('2026-12-31', 'DAY_ONLY'),
    startTime: saidTime('23:00', 'EXACT'),
    durationMinutes: 120,
  }),
  /** Dauer und Endzeit widersprechen sich: die Endzeit gilt, gelb. */
  dauerUndEnde: modelEntry({
    kind: 'EVENT',
    title: 'Probe',
    fragment: 'Morgen um 19 Uhr Probe bis 21 Uhr, eine Stunde',
    date: said('2026-12-03', 'TODAY_OFFSET', { offset: 1 }),
    startTime: saidTime('19:00', 'EXACT'),
    endTime: saidTime('21:00', 'EXACT'),
    durationMinutes: 60,
  }),
  /** Ganztägig, aber mit Uhrzeit: mit Uhrzeit, gelb. */
  ganztaegigMitUhrzeit: modelEntry({
    kind: 'EVENT',
    title: 'Ausflug',
    fragment: 'Am Samstag ganztägig Ausflug, Abfahrt um 8 Uhr',
    allDay: true,
    date: said('2026-12-05', 'WEEKDAY', { weekday: 6 }),
    startTime: saidTime('08:00', 'EXACT'),
  }),
  /** Befund (a): `date` auf einer Aufgabe. */
  aufgabeMitDate: modelEntry({
    kind: 'TASK',
    title: 'Steuern einreichen',
    fragment: 'Am Freitag Steuern einreichen',
    date: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
  }),
  /** Befund (a): `dueDate` auf einem Termin. */
  terminMitDueDate: modelEntry({
    kind: 'EVENT',
    title: 'Coiffeur',
    fragment: 'Coiffeur am Freitag um 14 Uhr',
    dueDate: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
    startTime: saidTime('14:00', 'EXACT'),
    durationMinutes: 45,
  }),
  /** Befund (a): `dueDate` auf einem Artikel. */
  besorgenMitDueDate: modelEntry({
    kind: 'PURCHASE',
    title: 'Geschenk für Anna',
    fragment: 'bis Samstag ein Geschenk für Anna',
    dueDate: said('2026-12-05', 'WEEKDAY', { weekday: 6 }),
  }),
  /** Befund (a): `date` auf einer Sendung → Zielfeld der Sendungsart. */
  sendungMitDate: modelEntry({
    kind: 'SHIPMENT',
    title: 'Paket',
    fragment: 'das Paket liegt bereit, abholen bis Montag',
    shipmentType: 'READY',
    date: said('2026-12-07', 'WEEKDAY', { weekday: 1 }),
  }),
  /** Richtungsfremdes Datum ohne Platz: geleert, Zielfeld rot. */
  sendungRichtungsfremd: modelEntry({
    kind: 'SHIPMENT',
    title: 'Schuhe',
    fragment: 'Schuhe zurückschicken bis Freitag, kamen am Montag',
    shipmentType: 'RETURN',
    merchant: 'Zalando',
    sendBy: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
    expectedOn: said('2026-12-07', 'WEEKDAY', { weekday: 1 }),
  }),
  /** Richtungsfremdes Datum mit Platz: wandert ins Zielfeld. */
  sendungRichtungsfremdMitPlatz: modelEntry({
    kind: 'SHIPMENT',
    title: 'Velo-Ersatzteil',
    fragment: 'Velo-Ersatzteil kommt am Freitag',
    shipmentType: 'EXPECTED',
    sendBy: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
  }),
  /** Versand mit Abgabeort: plant die Abgabe-Aufgabe. */
  versandMitAbgabeort: modelEntry({
    kind: 'SHIPMENT',
    title: 'Päckli für Grosi',
    fragment: 'Päckli für Grosi auf der Post Bahnhof aufgeben',
    shipmentType: 'SEND',
    pickupPlace: 'Post Bahnhof',
  }),
  /** Sendungsart nicht erkannt. */
  sendungOhneArt: modelEntry({
    kind: 'SHIPMENT',
    title: 'Paket von Galaxus',
    fragment: 'irgendwas mit dem Galaxus-Paket',
    merchant: 'Galaxus',
  }),
  /** Mehrdeutiger und neuer Laden, auch als Händler und Abholort. */
  mehrdeutigerLaden: modelEntry({
    kind: 'PURCHASE',
    title: 'Batterien',
    fragment: 'Batterien im Co',
    places: ['Co'],
  }),
  neuerHaendlerUndAbholort: modelEntry({
    kind: 'SHIPMENT',
    title: 'Bohrmaschine',
    fragment: 'die Bohrmaschine von Brack liegt in der Landi bereit',
    shipmentType: 'READY',
    merchant: 'brack',
    pickupPlace: 'Landi',
  }),
  mehrdeutigerAbholort: modelEntry({
    kind: 'SHIPMENT',
    title: 'Jacke',
    fragment: 'die Jacke im Coop abholen',
    shipmentType: 'READY',
    pickupPlace: 'Coo',
  }),
  /** Unbekannter Tag fällt still weg. */
  unbekannterTag: modelEntry({
    kind: 'TASK',
    title: 'Bewerbung schreiben',
    fragment: 'Bewerbung schreiben, für den Verein',
    tags: ['Verein', 'arbeit'],
  }),
  /** Eszett in allen Textfeldern. */
  eszett: [
    modelEntry({
      kind: 'EVENT',
      title: `Gru${SHARP_S}wort halten`,
      fragment: `Am Freitag um 18 Uhr das Gru${SHARP_S}wort an der Stra${SHARP_S}e halten`,
      date: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
      startTime: saidTime('18:00', 'EXACT'),
      durationMinutes: 30,
      location: `Hauptstra${SHARP_S}e 1`,
      note: `Blumen gie${SHARP_S}en`,
    }),
    modelEntry({
      kind: 'PURCHASE',
      title: `Sü${SHARP_S}stoff`,
      fragment: `Sü${SHARP_S}stoff, eine gro${SHARP_S}e Packung, im Gro${SHARP_S}markt`,
      quantity: `1 gro${SHARP_S}e Packung`,
      note: `nicht die sü${SHARP_S}e`,
      places: [`Gro${SHARP_S}markt`],
    }),
    modelEntry({
      kind: 'SHIPMENT',
      title: `Grü${SHARP_S}e`,
      fragment: 'Karte versenden',
      shipmentType: 'SEND',
      tracking: `AB${SHARP_S}12`,
      note: `Gru${SHARP_S}karte`,
    }),
  ],
  /** Satzteil länger als 60 Zeichen. */
  langerSatzteil: modelEntry({
    kind: 'TASK',
    title: 'Bericht schreiben',
    fragment:
      'Ähm, also bis nächsten Freitag muss ich unbedingt noch den langen Bericht für die Arbeit schreiben',
  }),
  /** Änderungswunsch, bei dem die KI trotzdem Felder füllt. */
  aenderungMitFeldern: modelEntry({
    kind: 'CHANGE',
    title: 'Zahnarzt auf Freitag verschieben',
    fragment: 'verschieb den Zahnarzt auf Freitag um 10',
    date: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
    startTime: saidTime('10:00', 'BARE'),
    places: ['Coop'],
    tags: ['Arbeit'],
    recurrence: 'jeden Freitag',
    unsure: ['kind'],
  }),
  /** Ein Datum, das es nicht gibt. */
  einunddreissigsterNovember: modelEntry({
    kind: 'TASK',
    title: 'Abo kündigen',
    fragment: 'Abo bis 31. November kündigen',
    dueDate: said('2026-11-31', 'NO_YEAR'),
  }),
} satisfies Record<string, DictationModelEntry | DictationModelEntry[]>

/** Mehr als 30 Einträge: «Artikel 1» bis «Artikel 32». */
export function vieleEintraege(count = 32): DictationModelEntry[] {
  return Array.from({ length: count }, (_, i) =>
    modelEntry({ kind: 'PURCHASE', title: `Artikel ${i + 1}`, fragment: `Artikel ${i + 1}` }),
  )
}
