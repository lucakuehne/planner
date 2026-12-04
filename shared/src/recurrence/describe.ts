import { localDateOf, type PlainDate } from '../time/timezone.js'
import { type CalendarUnit } from '../time/wall-clock.js'
import { countOccurrences, endsAtForCount } from './expand.js'
import { parseRecurrenceRule, type RecurrenceRuleParts, type RruleWeekday } from './rule.js'
import type { RecurrenceSeriesLike } from './types.js'

/**
 * Eine Wiederholungsregel als deutscher Satz.
 *
 * `FREQ=MONTHLY;BYDAY=-1FR` sagt niemandem etwas; „monatlich am letzten
 * Freitag" schon. Der Satz steht im Wiederholungs-Editor direkt unter den
 * Eingabefeldern und ist die eigentliche Kontrolle — wer seine Absicht dort
 * wiedererkennt, hat richtig eingestellt.
 *
 * Die Beschreibung lebt in `/shared` und nicht im Frontend, weil sie dieselbe
 * Regel liest wie die Expansion. Zwei Auslegungen derselben Regel — eine zum
 * Anzeigen, eine zum Rechnen — wären genau die Sorte Abweichung, die man erst
 * Monate später bemerkt.
 */

const WOCHENTAGE: Record<RruleWeekday, string> = {
  MO: 'Montag',
  TU: 'Dienstag',
  WE: 'Mittwoch',
  TH: 'Donnerstag',
  FR: 'Freitag',
  SA: 'Samstag',
  SU: 'Sonntag',
}

const MONATE: Record<number, string> = {
  1: 'Januar',
  2: 'Februar',
  3: 'März',
  4: 'April',
  5: 'Mai',
  6: 'Juni',
  7: 'Juli',
  8: 'August',
  9: 'September',
  10: 'Oktober',
  11: 'November',
  12: 'Dezember',
}

/** „am ersten", „am letzten" — Ordnungszahlen im Dativ. */
const ORDINAL_VORWAERTS = ['', 'ersten', 'zweiten', 'dritten', 'vierten', 'fünften']
const ORDINAL_RUECKWAERTS = ['', 'letzten', 'vorletzten']

function ordinal(nth: number): string {
  if (nth > 0) return ORDINAL_VORWAERTS[nth] ?? `${nth}.`
  return ORDINAL_RUECKWAERTS[-nth] ?? `${-nth}.-letzten`
}

/** „Montag", aber typsicher: der Wert kommt aus einer geprüften Regel. */
function tagname(weekday: RruleWeekday): string {
  return WOCHENTAGE[weekday]
}

/** „Montag und Mittwoch", „Montag, Mittwoch und Freitag". */
function aufzaehlung(teile: readonly string[]): string {
  if (teile.length <= 1) return teile[0] ?? ''
  return `${teile.slice(0, -1).join(', ')} und ${teile.at(-1)}`
}

function rhythmus(parts: RecurrenceRuleParts): string {
  const n = parts.interval
  switch (parts.freq) {
    case 'DAILY':
      return n === 1 ? 'täglich' : `alle ${n} Tage`
    case 'WEEKLY':
      return n === 1 ? 'wöchentlich' : `alle ${n} Wochen`
    case 'MONTHLY':
      return n === 1 ? 'monatlich' : `alle ${n} Monate`
    case 'YEARLY':
      return n === 1 ? 'jährlich' : `alle ${n} Jahre`
  }
}

function wann(parts: RecurrenceRuleParts): string {
  const gezaehlt = parts.byDay.filter((d) => d.nth !== null)
  const schlicht = parts.byDay.filter((d) => d.nth === null)

  if (gezaehlt.length > 0) {
    return ` am ${aufzaehlung(gezaehlt.map((d) => `${ordinal(d.nth as number)} ${tagname(d.weekday)}`))}`
  }

  if (parts.freq === 'YEARLY' && parts.byMonth.length > 0) {
    const monate = aufzaehlung(parts.byMonth.map((m) => MONATE[m] ?? String(m)))
    if (parts.byMonthDay.length > 0) {
      return ` am ${aufzaehlung(parts.byMonthDay.map((d) => `${d}.`))} ${monate}`
    }
    return ` im ${monate}`
  }

  if (schlicht.length > 0) {
    return ` am ${aufzaehlung(schlicht.map((d) => tagname(d.weekday)))}`
  }

  if (parts.byMonthDay.length > 0) {
    // Von hinten gezählt liest sich als Wort besser als als Zahl: „am -1." wäre
    // eine Zumutung.
    const tage = parts.byMonthDay.map((d) => (d > 0 ? `${d}.` : `${ordinal(d)} Tag`))
    return ` am ${aufzaehlung(tage)}`
  }

  if (parts.byMonth.length > 0) {
    return ` im ${aufzaehlung(parts.byMonth.map((m) => MONATE[m] ?? String(m)))}`
  }

  return ''
}

/**
 * Beschreibt eine Regel auf Deutsch — oder sagt, warum sie nicht geht.
 *
 * Eine unlesbare Regel bekommt die Fehlermeldung des Prüfers als Text. Das ist
 * Absicht: im Editor steht dann dort, was fehlt, statt einer leeren Zeile.
 */
export function describeRecurrence(rrule: string): string {
  const parsed = parseRecurrenceRule(rrule)
  if (!parsed.ok) return parsed.reason
  return `${rhythmus(parsed.parts)}${wann(parsed.parts)}`
}

const EINHEITEN: Record<CalendarUnit, [string, string]> = {
  DAY: ['einen Tag', 'Tage'],
  WEEK: ['eine Woche', 'Wochen'],
  MONTH: ['einen Monat', 'Monate'],
  YEAR: ['ein Jahr', 'Jahre'],
}

/** „6 Wochen nach dem Abhaken" — der andere Modus, ohne Regeltext. */
export function describeAfterCompletion(count: number, unit: CalendarUnit): string {
  const [eins, viele] = EINHEITEN[unit]
  return count === 1 ? `${eins} nach dem Abhaken` : `${count} ${viele} nach dem Abhaken`
}

/**
 * Wie das Ende einer Serie im Editor anzuzeigen ist.
 *
 * Gespeichert ist nur `endsAt` — ein Zeitpunkt. Ob der Benutzer „bis zum
 * 31.12." oder „nach 12 Terminen" gemeint hat, steht nirgends, und es soll
 * auch nirgends stehen: eine zweite Spalte für die Absicht wäre eine zweite
 * Wahrheit über dasselbe und würde beim ersten Regelwechsel auseinanderlaufen.
 *
 * Stattdessen wird zurückgerechnet: zählt man die Vorkommen bis zur Grenze und
 * fragt dann, welche Grenze genau diese Anzahl ergäbe, und kommt dieselbe
 * heraus, dann ist die Grenze aus einer Anzahl entstanden — anders entsteht
 * ein solcher Wert (eine Sekunde nach einem Vorkommen) gar nicht. Sonst ist es
 * ein vom Benutzer gewähltes Datum.
 */
export interface RecurrenceEndDescription {
  kind: 'NEVER' | 'UNTIL' | 'COUNT'
  /** Der letzte Tag, **inklusiv**. Formatiert wird erst in der Oberfläche. */
  lastDate: PlainDate | null
  count: number | null
}

export function describeRecurrenceEnd(series: RecurrenceSeriesLike): RecurrenceEndDescription {
  if (series.endsAt === null) return { kind: 'NEVER', lastDate: null, count: null }

  const zone = series.anchorTimezone
  // Die Grenze ist exklusiv; angezeigt wird der letzte Tag, an dem noch etwas
  // stattfindet.
  const lastDate = localDateOf(new Date(series.endsAt.getTime() - 1000), zone)
  const count = countOccurrences(series, series.endsAt)
  const canonical = count > 0 ? endsAtForCount(series, count) : null

  return canonical !== null && canonical.getTime() === series.endsAt.getTime()
    ? { kind: 'COUNT', lastDate, count }
    : { kind: 'UNTIL', lastDate, count: null }
}
