import type { DictationFlagCode, DictationFlagLevel } from '../contracts/dictation.js'
import { addPlainDays, mondayOf, plainDateOf, plainWeekday } from '../procurement/plain-date.js'
import type { PlainDate } from '../time/timezone.js'
import { formatDictationDay } from './format.js'
import type { DictationDateBasis, DictationTimeBasis } from './model-entry.js'

/**
 * Datums- und Uhrzeitregeln des Diktats (`docs/spec-diktat.md`, 3.4.3).
 *
 * Der Code rechnet Daten und Uhrzeiten aus der Grundlage (`basis`) selbst;
 * der Wert der KI dient nur zum Gegenprüfen. Ohne Luxon und ohne Uhr:
 * Datumsrechnung über `procurement/plain-date.ts`, `today` kommt von aussen.
 * Referenz für die Regeln ist `resolveDate` in
 * `backend/scripts/dictation-eval/score.ts` (Befund B-6); die Spezifikation
 * ergänzt die Marken und die Fälle «schon vorbei» (Entscheid 12).
 */

/** `end` für `dueDate`, `endDate`, `neededBy`, `pickupUntil`, `sendBy`; sonst `start`. */
export type DictationDateRole = 'start' | 'end'

/** Eine Marke, bevor sie an ein Feld gehängt wird. */
export interface DictationMark {
  level: DictationFlagLevel
  code: DictationFlagCode
  detail: string | null
}

export interface ResolvedDate {
  date: PlainDate | null
  marks: DictationMark[]
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_PATTERN = /^(\d{1,2}):(\d{2})$/

function mark(level: DictationFlagLevel, code: DictationFlagCode, detail: string | null = null) {
  return { level, code, detail }
}

/** Der Wert der KI als gültiges Datum, sonst `null`. */
function validDate(value: string): PlainDate | null {
  const match = DATE_PATTERN.exec(value.trim())
  if (!match) return null
  return plainDateOf(Number(match[1]), Number(match[2]), Number(match[3]))
}

/** «KI: 31.11.» für ein Datum, das es nicht gibt (oder `null` ohne Form). */
function saidDateDetail(value: string, today: PlainDate): string | null {
  const match = DATE_PATTERN.exec(value.trim())
  if (!match) return null
  const year = match[1] === today.slice(0, 4) ? '' : match[1]
  return `KI: ${match[3]}.${match[2]}.${year}`
}

function lastDayOfMonth(year: number, month: number): PlainDate {
  // Monat 1-basiert; `Date.UTC` rollt Monate über 12 hinaus selbst über.
  const ms = Date.UTC(year, month, 0)
  return new Date(ms).toISOString().slice(0, 10)
}

/** Monat `k` nach dem Monat von `today`, als Jahr und Monat (1-basiert). */
function monthAfter(today: PlainDate, k: number): { year: number; month: number } {
  const index = Number(today.slice(0, 4)) * 12 + (Number(today.slice(5, 7)) - 1) + k
  return { year: Math.floor(index / 12), month: (index % 12) + 1 }
}

/**
 * Nächstes Vorkommen von Monat und Tag ab `today` (heute eingeschlossen),
 * bis 8 Jahre voraus, damit auch ein 29.02. sein Schaltjahr findet.
 */
function nextMonthDay(month: number, day: number, today: PlainDate): PlainDate | null {
  const year = Number(today.slice(0, 4))
  for (let y = year; y <= year + 8; y += 1) {
    const candidate = plainDateOf(y, month, day)
    if (candidate !== null && candidate >= today) return candidate
  }
  return null
}

/** Monat und Tag aus dem Wert der KI, wenn es diese Kombination gibt (29.02. ja, 31.11. nein). */
function monthDayOf(value: string): { month: number; day: number } | null {
  const match = DATE_PATTERN.exec(value.trim())
  if (!match) return null
  const month = Number(match[2])
  const day = Number(match[3])
  // 2000 ist ein Schaltjahr: so gilt der 29.02. als möglich.
  return plainDateOf(2000, month, day) === null ? null : { month, day }
}

function isWeekday(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 7
}

/** Grundlagen, bei denen der Code rechnet und den Wert der KI nur gegenprüft. */
const WEEKDAY_BASES: ReadonlySet<DictationDateBasis> = new Set([
  'WEEKDAY',
  'THIS_WEEKDAY',
  'NEXT_WEEKDAY',
])

export function resolveModelDate(
  input: { value: string; basis: DictationDateBasis; weekday: number; offset: number },
  role: DictationDateRole,
  today: PlainDate,
): ResolvedDate {
  const { basis, weekday: w } = input
  const o = Number.isInteger(input.offset) ? input.offset : 0
  const said = validDate(input.value)
  const monday = mondayOf(today)
  const todayWeekday = plainWeekday(today)
  const marks: DictationMark[] = []

  if (basis === 'NONE') return { date: null, marks }

  if (basis === 'ABSOLUTE' || basis === 'OTHER') {
    if (basis === 'OTHER') marks.push(mark('UNSURE', 'MODEL_UNSURE'))
    if (said === null) {
      if (basis === 'ABSOLUTE') {
        marks.push(mark('INVALID', 'INVALID_DATE', saidDateDetail(input.value, today)))
      }
      return { date: null, marks }
    }
    if (said < today) marks.push(mark('PAST', 'PAST'))
    return { date: said, marks }
  }

  if (basis === 'NO_YEAR') {
    // Das Jahr bestimmt der Code; Monat und Tag kommen von der KI. Deshalb
    // keine Gegenprüfung und nie PAST (Entscheid 12).
    const monthDay = monthDayOf(input.value)
    const date = monthDay ? nextMonthDay(monthDay.month, monthDay.day, today) : null
    if (date === null) {
      marks.push(mark('INVALID', 'INVALID_DATE', saidDateDetail(input.value, today)))
    }
    return { date, marks }
  }

  if (WEEKDAY_BASES.has(basis) && !isWeekday(w)) {
    // Ungültiger Wochentag: der Wert der KI, falls gültig, sonst nichts; beides gelb.
    marks.push(mark('UNSURE', 'RECALCULATED'))
    // Der Wert der KI gilt hier unbesehen; ist er vorbei, gleich rot statt
    // erst bei der Neuprüfung.
    if (said !== null && said < today) marks.push(mark('PAST', 'PAST'))
    return { date: said, marks }
  }

  let date: PlainDate | null
  switch (basis) {
    case 'TODAY_OFFSET':
      date = addPlainDays(today, o)
      if (o < 0) marks.push(mark('PAST', 'PAST'))
      break
    case 'WEEKDAY': {
      let ahead = (w - todayWeekday + 7) % 7
      if (ahead === 0) {
        ahead = 7
        marks.push(mark('UNSURE', 'SAME_WEEKDAY'))
      }
      date = addPlainDays(today, ahead)
      break
    }
    case 'THIS_WEEKDAY':
      date = addPlainDays(monday, w - 1)
      if (date < today) {
        date = addPlainDays(monday, 7 + w - 1)
        marks.push(mark('UNSURE', 'THIS_OR_NEXT_WEEK'))
      }
      break
    case 'NEXT_WEEKDAY':
      date = addPlainDays(monday, 7 + w - 1)
      if (w > todayWeekday) marks.push(mark('UNSURE', 'THIS_OR_NEXT_WEEK'))
      break
    case 'WEEKEND':
      date = addPlainDays(monday, 7 * o + (role === 'end' ? 6 : 5))
      if (role === 'start' && date < today) date = today
      break
    case 'WEEK_END':
      date = addPlainDays(monday, 7 * o + 4)
      if (date < today) {
        date = addPlainDays(date, 7)
        marks.push(mark('UNSURE', 'THIS_OR_NEXT_WEEK'))
      }
      break
    case 'NEXT_WEEK':
      date = addPlainDays(monday, 7 * Math.max(1, o) + (role === 'end' ? 6 : 0))
      break
    case 'NEXT_WEEK_START':
      date = addPlainDays(monday, 7 * Math.max(1, o))
      break
    case 'WEEKS_OFFSET':
      date = addPlainDays(today, 7 * o)
      if (o < 0) marks.push(mark('PAST', 'PAST'))
      break
    case 'MONTH_END': {
      const { year, month } = monthAfter(today, o)
      date = lastDayOfMonth(year, month)
      break
    }
    case 'DAY_ONLY': {
      const match = DATE_PATTERN.exec(input.value.trim())
      const day = match ? Number(match[3]) : NaN
      date = null
      let skipped = false
      if (day >= 1 && day <= 31) {
        for (let k = 0; k <= 12 && date === null; k += 1) {
          const { year, month } = monthAfter(today, k)
          const candidate = plainDateOf(year, month, day)
          if (candidate !== null && candidate >= today) date = candidate
          // Ein Monat ohne diesen Tag («am 30.» im Februar) wird übersprungen.
          else if (candidate === null) skipped = true
        }
      }
      if (date === null) {
        marks.push(mark('INVALID', 'INVALID_DATE', saidDateDetail(input.value, today)))
        return { date, marks }
      }
      if (skipped) marks.push(mark('UNSURE', 'RECALCULATED'))
      // Befund (b): «bis 15. Januar» kam als DAY_ONLY mit 2027-01-15. Gleicher
      // Tag, anderer Monat: Der Monat der KI gilt (Regel von NO_YEAR), gelb.
      // Nur wenn ihr Datum nicht schon vorbei ist: Ein «am 1.» mit 2026-12-01
      // am 02.12. meint den 01.01., nicht den 01.12. des nächsten Jahres.
      if (said !== null && said >= today && said.slice(5, 7) !== date.slice(5, 7)) {
        const monthDay = monthDayOf(said)
        const byMonth = monthDay ? nextMonthDay(monthDay.month, monthDay.day, today) : null
        if (byMonth !== null) {
          marks.push(mark('UNSURE', 'RECALCULATED'))
          return { date: byMonth, marks }
        }
      }
      break
    }
    default:
      date = null
  }

  // Gegenprüfung: Die Rechnung gilt; weicht die KI ab, wird das Datum gelb.
  if (date !== null && said !== null && said !== date) {
    marks.push(mark('UNSURE', 'RECALCULATED', `KI: ${formatDictationDay(said, today)}`))
  }
  return { date, marks }
}

export interface ResolvedTime {
  /** `HH:MM` oder `null`. */
  time: string | null
  /** Nur bei einer Endzeit: liegt am Folgetag. */
  nextDay: boolean
  marks: DictationMark[]
}

/** Minuten seit Mitternacht, wenn der Wert eine gültige Uhrzeit ist. */
function parseTime(value: string): number | null {
  const match = TIME_PATTERN.exec(value.trim())
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return null
  return hour * 60 + minute
}

/** `HH:MM` aus Minuten seit Mitternacht (beliebig viele Tage, wird umgebrochen). */
export function clockTimeOf(minutes: number): string {
  const wrapped = ((minutes % 1440) + 1440) % 1440
  const hour = Math.floor(wrapped / 60)
  const minute = wrapped % 60
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/** Minuten seit Mitternacht einer Uhrzeit `HH:MM` (ungültig: `null`). */
export function clockMinutesOf(time: string | null): number | null {
  return time === null ? null : parseTime(time)
}

/** Stunde 1 bis 12, wie sie ohne Zusatz gesagt wurde. */
function bareHour(minutes: number): number {
  const hour = Math.floor(minutes / 60) % 12
  return hour === 0 ? 12 : hour
}

/** Beginn (oder alleinstehende Uhrzeit). */
export function resolveModelTime(input: {
  value: string
  basis: DictationTimeBasis
}): ResolvedTime {
  const none: ResolvedTime = { time: null, nextDay: false, marks: [] }
  if (input.basis === 'NONE') return none
  const said = parseTime(input.value)
  if (said === null) {
    return { time: null, nextDay: false, marks: [mark('UNSURE', 'MODEL_UNSURE')] }
  }
  const saidText = clockTimeOf(said)

  if (input.basis === 'EXACT') return { time: saidText, nextDay: false, marks: [] }

  if (input.basis === 'DAYPART') {
    // «über Mittag» ist eindeutig genug, «heute Abend» nicht.
    const marks = said === 12 * 60 ? [] : [mark('UNSURE', 'DAYPART')]
    return { time: saidText, nextDay: false, marks }
  }

  // BARE: 1 bis 6 Uhr heisst nachmittags, 7 bis 11 vormittags, 12 Mittag.
  const h = bareHour(said)
  const hour = h <= 6 ? h + 12 : h
  const time = clockTimeOf(hour * 60 + (said % 60))
  const marks: DictationMark[] = []
  if (h >= 7 && h <= 9) marks.push(mark('UNSURE', 'MORNING_OR_EVENING'))
  if (time !== saidText) marks.push(mark('UNSURE', 'RECALCULATED', `KI: ${saidText}`))
  return { time, nextDay: false, marks }
}

/** Ende: bei `BARE` die erste passende Uhrzeit nach `start`. */
export function resolveEndTime(
  input: { value: string; basis: DictationTimeBasis },
  start: string | null,
): ResolvedTime {
  const startMinutes = clockMinutesOf(start)
  if (input.basis !== 'BARE' || startMinutes === null) return resolveModelTime(input)

  const said = parseTime(input.value)
  if (said === null) {
    return { time: null, nextDay: false, marks: [mark('UNSURE', 'MODEL_UNSURE')] }
  }
  const h = bareHour(said)
  const minute = said % 60
  const candidates =
    h === 12 ? [12 * 60 + minute, minute] : [h * 60 + minute, (h + 12) * 60 + minute]
  // Abstand auf dem 24-Stunden-Kreis; gleich wie der Beginn zählt als ein ganzer Tag.
  const distance = (candidate: number) => {
    const d = (candidate - startMinutes + 1440) % 1440
    return d === 0 ? 1440 : d
  }
  const chosen = candidates.reduce((best, c) => (distance(c) < distance(best) ? c : best))
  const nextDay = chosen <= startMinutes
  return {
    time: clockTimeOf(chosen),
    nextDay,
    marks: nextDay ? [mark('UNSURE', 'NEXT_DAY')] : [],
  }
}
