import { z } from 'zod'
import {
  addCalendarOffset,
  resolveWallClock,
  startOfWallDay,
  wallClockOf,
  withWallTime,
  type CalendarUnit,
} from '../time/wall-clock.js'
import { APP_TIMEZONE } from '../time/timezone.js'

/**
 * Die kleine Ausdruckssprache für relative Daten in Aktionen.
 *
 * `+6w` · `trigger_date - 3d` · `today` · `now` · `today + 2w @14:00`
 *
 * Sie ist bewusst winzig. Eine Regel soll sagen können „die neue Aufgabe ist
 * in sechs Wochen fällig", und mehr nicht — jede weitere Möglichkeit wäre eine
 * weitere Art, sich zu vertun, und die Auswirkung sähe man erst, wenn die
 * Aufgabe zum falschen Zeitpunkt auftaucht.
 *
 * **Gerechnet wird in Kalendereinheiten auf der Wanduhr.** „In drei Monaten"
 * ab dem 31. Januar ist der 30. April, und „in 14 Tagen" behält über die
 * Zeitumstellung hinweg dieselbe Tageszeit. Mit Minuten ginge weder das eine
 * noch das andere.
 */

/** Woran sich ein Ausdruck festmacht. */
export const EXPRESSION_ANCHORS = ['today', 'now', 'trigger_date'] as const

export type ExpressionAnchor = (typeof EXPRESSION_ANCHORS)[number]

export interface ExpressionContext {
  now: Date
  /**
   * Das Datum, um das es beim Auslöser ging — etwa die Deadline der
   * abgehakten Aufgabe. Fehlt es, fällt `trigger_date` auf `now` zurück.
   */
  triggerDate?: Date | null
  zone?: string
}

export type ExpressionResult = { ok: true; value: Date } | { ok: false; reason: string }

const UNITS: Record<string, CalendarUnit> = {
  d: 'DAY',
  w: 'WEEK',
  m: 'MONTH',
  y: 'YEAR',
}

const TOKEN = /^([+-])\s*(\d{1,4})\s*([dwmy])$/i

/**
 * Eine Uhrzeit am Ende: `today + 2w @14:00`.
 *
 * Keine Einheit „Stunden" im Versatz: eine Verschiebung um Stunden über die
 * Zeitumstellung hätte zwei vertretbare Antworten, eine feste Uhrzeit auf der
 * Wanduhr nur eine.
 */
const WALL_TIME = /@\s*([01]\d|2[0-3]):([0-5]\d)$/

/** Trennt die Uhrzeit ab — `null`, wenn keine dasteht. */
function splitWallTime(roh: string): { rest: string; hour: number; minute: number } | null {
  const match = WALL_TIME.exec(roh)
  if (!match) return null
  return {
    rest: roh.slice(0, match.index).trim(),
    hour: Number(match[1]),
    minute: Number(match[2]),
  }
}

/**
 * Wertet einen Ausdruck aus.
 *
 * Ohne Anker gilt `today` — wer `+6w` schreibt, meint „in sechs Wochen", und
 * das ist ein Tag, kein Zeitpunkt. `now` liefert dagegen den genauen
 * Augenblick; es ist für Felder gedacht, bei denen die Uhrzeit zählt.
 */
export function evaluateDateExpression(
  expression: string,
  ctx: ExpressionContext,
): ExpressionResult {
  const zone = ctx.zone ?? APP_TIMEZONE
  const eingabe = expression.trim().toLowerCase()
  if (eingabe === '') return { ok: false, reason: 'Der Ausdruck ist leer.' }

  // Eine Uhrzeit am Ende wird abgetrennt und erst ganz zuletzt gesetzt: sie
  // gilt für den Tag, auf den die Versätze führen, nicht für den Anker.
  const uhr = splitWallTime(eingabe)
  if (eingabe.includes('@') && !uhr) {
    return { ok: false, reason: 'Die Uhrzeit ist nicht lesbar (erwartet z.B. @09:00).' }
  }
  const roh = uhr ? uhr.rest : eingabe
  if (roh === '') return { ok: false, reason: 'Vor der Uhrzeit fehlt der Tag (z.B. today @09:00).' }

  // Der Anker steht vorn, falls er dasteht.
  let rest = roh
  let anchor: ExpressionAnchor = 'today'
  for (const kandidat of EXPRESSION_ANCHORS) {
    if (
      rest === kandidat ||
      rest.startsWith(`${kandidat} `) ||
      rest.startsWith(`${kandidat}+`) ||
      rest.startsWith(`${kandidat}-`)
    ) {
      anchor = kandidat
      rest = rest.slice(kandidat.length).trim()
      break
    }
  }

  const basis = anchorInstant(anchor, ctx)
  let wall = wallClockOf(basis, zone)
  // `today` heisst der Tag, nicht der Augenblick. Sonst bekäme eine Aufgabe
  // „in sechs Wochen" die Uhrzeit, zu der zufällig abgehakt wurde.
  if (anchor !== 'now') wall = startOfWallDay(wall)

  if (rest === '') return { ok: true, value: finish(wall, uhr, zone) }

  // Mehrere Versätze hintereinander sind erlaubt: `+1m -3d` ist „in einem
  // Monat, drei Tage früher".
  for (const stueck of rest.split(/(?=[+-])/)) {
    const teil = stueck.trim()
    if (teil === '') continue

    const match = TOKEN.exec(teil)
    if (!match) {
      return { ok: false, reason: `„${teil}" ist kein gültiger Versatz (erwartet z.B. +6w).` }
    }
    const [, zeichen, zahl, einheit] = match
    const unit = UNITS[einheit!.toLowerCase()]
    if (!unit) return { ok: false, reason: `„${einheit}" ist keine bekannte Einheit.` }

    const count = Number(zahl) * (zeichen === '-' ? -1 : 1)
    if (count === 0) continue
    wall = addCalendarOffset(wall, count, unit)
  }

  return { ok: true, value: finish(wall, uhr, zone) }
}

/** Setzt die Uhrzeit, falls eine verlangt ist, und macht einen Zeitpunkt daraus. */
function finish(
  wall: ReturnType<typeof wallClockOf>,
  uhr: { hour: number; minute: number } | null,
  zone: string,
): Date {
  const mitUhr = uhr ? withWallTime(wall, { hour: uhr.hour, minute: uhr.minute, second: 0 }) : wall
  return resolveWallClock(mitUhr, zone)
}

function anchorInstant(anchor: ExpressionAnchor, ctx: ExpressionContext): Date {
  if (anchor === 'trigger_date') return ctx.triggerDate ?? ctx.now
  return ctx.now
}

/** Nur die Form prüfen — für den Schreibpfad, ohne einen Zeitpunkt zu brauchen. */
export function isValidDateExpression(expression: string): boolean {
  return evaluateDateExpression(expression, { now: new Date(0) }).ok
}

/**
 * Der Ausdruck als Vertragsbaustein.
 *
 * Damit fliegt ein Tippfehler beim **Speichern** der Regel auf und nicht
 * nachts um drei, wenn sie auslöst und niemand zusieht.
 */
export const dateExpressionSchema = z
  .string()
  .max(64)
  .refine(
    isValidDateExpression,
    'Das ist kein gültiger Datumsausdruck (z.B. +6w oder today @09:00).',
  )

/** Der Ausdruck als deutscher Satz — für die Anzeige im Regel-Builder. */
export function describeDateExpression(expression: string): string {
  const eingabe = expression.trim().toLowerCase()
  if (eingabe === '') return ''
  const uhr = splitWallTime(eingabe)
  const roh = uhr ? uhr.rest : eingabe
  const uhrText = uhr
    ? ` um ${String(uhr.hour).padStart(2, '0')}:${String(uhr.minute).padStart(2, '0')}`
    : ''

  let rest = roh
  let anchorText = 'heute'
  for (const kandidat of EXPRESSION_ANCHORS) {
    if (rest.startsWith(kandidat)) {
      anchorText =
        kandidat === 'now' ? 'jetzt' : kandidat === 'trigger_date' ? 'dem Auslöserdatum' : 'heute'
      rest = rest.slice(kandidat.length).trim()
      break
    }
  }

  const EINHEITEN: Record<CalendarUnit, [string, string]> = {
    DAY: ['Tag', 'Tage'],
    WEEK: ['Woche', 'Wochen'],
    MONTH: ['Monat', 'Monate'],
    YEAR: ['Jahr', 'Jahre'],
  }

  const teile: string[] = []
  for (const stueck of rest.split(/(?=[+-])/)) {
    const match = TOKEN.exec(stueck.trim())
    if (!match) continue
    const [, zeichen, zahl, einheit] = match
    const unit = UNITS[einheit!.toLowerCase()]
    if (!unit) continue
    const [eins, viele] = EINHEITEN[unit]
    const anzahl = Number(zahl)
    const wort = anzahl === 1 ? eins : viele
    teile.push(`${zeichen === '-' ? 'minus' : 'plus'} ${anzahl} ${wort}`)
  }

  const tag = teile.length === 0 ? anchorText : `${anchorText} ${teile.join(' ')}`
  return `${tag}${uhrText}`
}
