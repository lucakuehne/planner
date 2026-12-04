/**
 * Der **bewusst begrenzte** Ausschnitt aus RFC 5545, den diese Anwendung
 * beherrscht.
 *
 * Unterstützt: `FREQ` DAILY/WEEKLY/MONTHLY/YEARLY, `INTERVAL`, `BYDAY`
 * (auch mit Zähler wie `2TU` oder `-1FR`), `BYMONTHDAY`, `BYMONTH`.
 *
 * Nicht unterstützt: `BYSETPOS`, `BYWEEKNO`, `BYYEARDAY`, abweichendes `WKST`
 * und alles unterhalb eines Tages. Das ist keine Nachlässigkeit, sondern eine
 * Entscheidung: der Wiederholungs-Editor bietet gar nicht erst an, was hier
 * nicht ankommt, und eine Regel, die sich nicht in Klartext erklären lässt,
 * hat in einer persönlichen Planung nichts verloren.
 *
 * Ebenfalls nicht im Regeltext: `COUNT` und `UNTIL` — das Ende einer Serie
 * steht an der Serie. Siehe `END_IN_RULE` weiter unten.
 *
 * Geprüft wird **vor** der Bibliothek und von Hand. Eine Regel, die rrule.js
 * stillschweigend anders auslegt als erwartet, wäre schlimmer als eine
 * abgelehnte — und die Ablehnung soll auf Deutsch sagen, was fehlt.
 *
 * **Dies ist die einzige Datei, die `rrule` kennen darf** (ESLint erzwingt es).
 * Alles darüber rechnet mit Wanduhrzeiten und weiss nicht, wer sie erzeugt.
 */

import { rrulestr } from 'rrule'
import { fromFloatingUtc, toFloatingUtc, type WallClock } from '../time/wall-clock.js'

export type RecurrenceFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'

export const RECURRENCE_FREQUENCIES: readonly RecurrenceFrequency[] = [
  'DAILY',
  'WEEKLY',
  'MONTHLY',
  'YEARLY',
]

/** Wochentage in RFC-Schreibweise, Montag zuerst. */
export const RRULE_WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const

export type RruleWeekday = (typeof RRULE_WEEKDAYS)[number]

/** Ein Wochentag, wahlweise mit Zähler: `2TU` = der zweite Dienstag. */
export interface RruleByDay {
  weekday: RruleWeekday
  /** `null` = jeder solche Wochentag. Negativ zählt von hinten: `-1` = der letzte. */
  nth: number | null
}

export interface RecurrenceRuleParts {
  freq: RecurrenceFrequency
  interval: number
  byDay: RruleByDay[]
  byMonthDay: number[]
  byMonth: number[]
}

export type RecurrenceRuleResult =
  { ok: true; parts: RecurrenceRuleParts } | { ok: false; reason: string }

const UNSUPPORTED = new Set([
  'BYSETPOS',
  'BYWEEKNO',
  'BYYEARDAY',
  'BYEASTER',
  'BYHOUR',
  'BYMINUTE',
  'BYSECOND',
])

/**
 * `COUNT` und `UNTIL` gehören **nicht** in den Regeltext.
 *
 * Das Ende einer Serie steht genau einmal, nämlich in ihrer Spalte `endsAt`.
 * Zwei Wahrheiten über dasselbe wären die Quelle für die klassischen
 * Serienfehler: ein „ab hier"-Schnitt müsste `COUNT` zurückrechnen und `UNTIL`
 * neu schreiben, und der Regeltext sähe nach jeder Bearbeitung anders aus als
 * das, was der Benutzer eingegeben hat.
 */
const END_IN_RULE = new Set(['COUNT', 'UNTIL'])

const BYDAY_PATTERN = /^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/

function fail(reason: string): RecurrenceRuleResult {
  return { ok: false, reason }
}

function parseIntegerList(raw: string): number[] | null {
  const out: number[] = []
  for (const piece of raw.split(',')) {
    const trimmed = piece.trim()
    if (!/^[+-]?\d+$/.test(trimmed)) return null
    out.push(Number(trimmed))
  }
  return out
}

/**
 * Liest eine Regel und sagt, ob sie in den unterstützten Ausschnitt fällt.
 *
 * Erwartet wird der reine Regelteil ohne `DTSTART` — der Anker steht an der
 * Serie und nicht im Text. Ein führendes `RRULE:` wird der Bequemlichkeit
 * halber geschluckt.
 */
export function parseRecurrenceRule(text: string): RecurrenceRuleResult {
  const cleaned = text.trim().replace(/^RRULE:/i, '')
  if (cleaned === '') return fail('Die Wiederholungsregel ist leer.')
  if (/\n|\r/.test(cleaned)) {
    return fail('Die Wiederholungsregel darf nur aus einer Zeile bestehen.')
  }
  if (/^DTSTART/i.test(cleaned)) {
    return fail('Der Beginn gehört an die Serie, nicht in die Regel (kein DTSTART).')
  }

  const parts: RecurrenceRuleParts = {
    freq: 'WEEKLY',
    interval: 1,
    byDay: [],
    byMonthDay: [],
    byMonth: [],
  }

  let hasFreq = false
  const seen = new Set<string>()

  for (const chunk of cleaned.split(';')) {
    if (chunk.trim() === '') continue
    const eq = chunk.indexOf('=')
    if (eq <= 0) return fail(`„${chunk}" ist kein gültiger Teil einer Wiederholungsregel.`)

    const name = chunk.slice(0, eq).trim().toUpperCase()
    const value = chunk
      .slice(eq + 1)
      .trim()
      .toUpperCase()

    if (seen.has(name)) return fail(`„${name}" kommt in der Regel doppelt vor.`)
    seen.add(name)

    if (UNSUPPORTED.has(name)) {
      return fail(`„${name}" wird nicht unterstützt — diese Regel lässt sich nicht berechnen.`)
    }
    if (END_IN_RULE.has(name)) {
      return fail(
        `„${name}" gehört nicht in die Regel — das Ende einer Serie steht an der Serie selbst.`,
      )
    }

    switch (name) {
      case 'FREQ': {
        if (!(RECURRENCE_FREQUENCIES as readonly string[]).includes(value)) {
          return fail(
            `„FREQ=${value}" wird nicht unterstützt. Möglich sind täglich, wöchentlich, ` +
              'monatlich und jährlich.',
          )
        }
        parts.freq = value as RecurrenceFrequency
        hasFreq = true
        break
      }

      case 'INTERVAL': {
        const interval = Number(value)
        if (!Number.isInteger(interval) || interval < 1 || interval > 999) {
          return fail('Der Abstand muss eine ganze Zahl zwischen 1 und 999 sein.')
        }
        parts.interval = interval
        break
      }

      case 'BYDAY': {
        const days: RruleByDay[] = []
        for (const piece of value.split(',')) {
          const match = BYDAY_PATTERN.exec(piece.trim())
          if (!match) return fail(`„${piece}" ist kein gültiger Wochentag.`)
          const nth = match[1] === undefined ? null : Number(match[1])
          if (nth !== null && (nth === 0 || nth < -53 || nth > 53)) {
            return fail(`„${piece}" hat keinen gültigen Zähler.`)
          }
          days.push({ weekday: match[2] as RruleWeekday, nth })
        }
        parts.byDay = days
        break
      }

      case 'BYMONTHDAY': {
        const list = parseIntegerList(value)
        if (!list) return fail('BYMONTHDAY muss aus ganzen Zahlen bestehen.')
        if (list.some((n) => n === 0 || n < -31 || n > 31)) {
          return fail('BYMONTHDAY muss zwischen -31 und 31 liegen (ohne 0).')
        }
        parts.byMonthDay = list
        break
      }

      case 'BYMONTH': {
        const list = parseIntegerList(value)
        if (!list) return fail('BYMONTH muss aus ganzen Zahlen bestehen.')
        if (list.some((n) => n < 1 || n > 12)) return fail('BYMONTH muss zwischen 1 und 12 liegen.')
        parts.byMonth = list
        break
      }

      case 'WKST': {
        // Der Wochenbeginn ist anwendungsweit auf Montag festgelegt. Ein
        // abweichendes WKST verschiebt bei INTERVAL > 1 die Wochengrenzen und
        // damit die ganze Serie — stillschweigend und schwer nachvollziehbar.
        if (value !== 'MO') {
          return fail('Ein abweichender Wochenbeginn (WKST) wird nicht unterstützt.')
        }
        break
      }

      default:
        return fail(`„${name}" wird in Wiederholungsregeln nicht unterstützt.`)
    }
  }

  if (!hasFreq) return fail('Der Regel fehlt die Angabe FREQ.')
  if (parts.freq === 'DAILY' && parts.byDay.length > 0) {
    return fail('Bei einer täglichen Wiederholung ist die Angabe von Wochentagen sinnlos.')
  }
  if (
    parts.byDay.some((d) => d.nth !== null) &&
    parts.freq !== 'MONTHLY' &&
    parts.freq !== 'YEARLY'
  ) {
    return fail(
      'Ein Zähler am Wochentag („der zweite Dienstag") ist nur monatlich oder jährlich möglich.',
    )
  }

  return { ok: true, parts }
}

/** Schreibt die geprüften Teile wieder als Regeltext — kanonisch und stabil. */
export function formatRecurrenceRule(parts: RecurrenceRuleParts): string {
  const out: string[] = [`FREQ=${parts.freq}`]
  if (parts.interval > 1) out.push(`INTERVAL=${parts.interval}`)
  if (parts.byDay.length > 0) {
    out.push(`BYDAY=${parts.byDay.map((d) => `${d.nth ?? ''}${d.weekday}`).join(',')}`)
  }
  if (parts.byMonthDay.length > 0) out.push(`BYMONTHDAY=${parts.byMonthDay.join(',')}`)
  if (parts.byMonth.length > 0) out.push(`BYMONTH=${parts.byMonth.join(',')}`)
  return out.join(';')
}

// ── Die Vorkommen einer Regel ────────────────────────────────────────────────

/**
 * Notbremse beim Ablaufen einer Regel.
 *
 * Nicht dasselbe wie die Obergrenze der Ausgabe: gezählt werden die
 * **Schritte**, nicht die Treffer. Eine Regel wie „jährlich am 29. Februar"
 * läuft drei Jahre leer, bevor sie etwas liefert.
 */
export const MAX_RULE_ITERATIONS = 20_000

export interface OccurrenceBatch {
  times: WallClock[]
  /** Es hätte mehr gegeben, als `limit` zuliess. */
  truncated: boolean
}

/** `20260302T090000Z` — die Basisschreibweise, die rrule.js erwartet. */
function basicUtc(instant: Date): string {
  return instant
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')
}

function ruleFor(parts: RecurrenceRuleParts, anchor: WallClock) {
  const lines = [
    `DTSTART:${basicUtc(toFloatingUtc(anchor))}`,
    `RRULE:${formatRecurrenceRule(parts)}`,
  ]
  return rrulestr(lines.join('\n'))
}

/**
 * Alle Vorkommen in `[from, to)` — beide Grenzen als Wanduhrzeit.
 *
 * Die obere Grenze ist **exklusiv**, wie überall in dieser Anwendung: sonst
 * erschiene ein Termin am Monatsersten in zwei aufeinanderfolgenden
 * Monatsansichten.
 */
export function occurrenceWallTimesBetween(
  parts: RecurrenceRuleParts,
  anchor: WallClock,
  from: WallClock,
  to: WallClock,
  limit: number,
): OccurrenceBatch {
  const upper = toFloatingUtc(to).getTime()
  const found = ruleFor(parts, anchor)
    .between(toFloatingUtc(from), toFloatingUtc(to), true)
    .filter((d) => d.getTime() < upper)

  return {
    times: found.slice(0, limit).map(fromFloatingUtc),
    truncated: found.length > limit,
  }
}

/**
 * Die nächsten `count` Vorkommen ab `after` (einschliesslich).
 *
 * Trägt die Vorschau im Editor und die Rückrechnung von „endet nach N
 * Terminen". Läuft die Regel von vorn ab und bricht ab, sobald genug beisammen
 * ist — eine Serie ohne Ende würde sonst nie fertig.
 */
export function occurrenceWallTimesAfter(
  parts: RecurrenceRuleParts,
  anchor: WallClock,
  after: WallClock,
  count: number,
): WallClock[] {
  if (count <= 0) return []

  const lower = toFloatingUtc(after).getTime()
  const out: WallClock[] = []
  let steps = 0

  ruleFor(parts, anchor).all((floating) => {
    if (++steps > MAX_RULE_ITERATIONS) return false
    if (floating.getTime() < lower) return true
    out.push(fromFloatingUtc(floating))
    return out.length < count
  })

  return out
}

/**
 * Erzeugt die Regel genau diese Wanduhrzeit?
 *
 * Gebraucht, wenn eine Regel geändert wurde: eine Ausnahme, deren Zeitpunkt
 * die neue Regel gar nicht mehr hervorbringt, ist gegenstandslos geworden.
 */
export function ruleProduces(
  parts: RecurrenceRuleParts,
  anchor: WallClock,
  at: WallClock,
): boolean {
  const point = toFloatingUtc(at)
  return ruleFor(parts, anchor).between(point, point, true).length > 0
}

/**
 * Rückt einen Wunschanker auf das erste Vorkommen der Regel.
 *
 * Wer „ab Mittwoch, jeden Montag" eingibt, meint den folgenden Montag. Der
 * Anker muss auf dem Raster der Regel liegen, sonst hinge die ganze Serie
 * schief: `INTERVAL=2` zählt von ihm aus.
 */
export function normalizeAnchor(parts: RecurrenceRuleParts, wish: WallClock): WallClock {
  const first = occurrenceWallTimesAfter(parts, wish, wish, 1)
  return first[0] ?? wish
}
