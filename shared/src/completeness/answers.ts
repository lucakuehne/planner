import { addPlainDays, plainDateOf, plainWeekday } from '../procurement/plain-date.js'
import {
  APP_TIMEZONE,
  endOfLocalDayExclusive,
  localDateOf,
  type PlainDate,
} from '../time/timezone.js'

/**
 * Die schnellen Antworten des Durchgangs «Vervollständigen»
 * (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 2.3). Rein gerechnet, damit
 * die Oberfläche nur noch Knöpfe zeigt.
 */

/** Dauer: 15 min, 30 min, 1 h, 2 h (danach «Andere …»). */
export const DURATION_QUICK_MINUTES = [15, 30, 60, 120] as const

/** Frist einer einmaligen Aufgabe (danach «Datum wählen …»). */
export const DEADLINE_QUICK_ANSWERS = [
  'TODAY',
  'TOMORROW',
  'END_OF_WEEK',
  'END_OF_NEXT_WEEK',
  'END_OF_MONTH',
] as const
export type DeadlineQuickAnswer = (typeof DEADLINE_QUICK_ANSWERS)[number]

export const DEADLINE_QUICK_LABELS: Readonly<Record<DeadlineQuickAnswer, string>> = {
  TODAY: 'Heute',
  TOMORROW: 'Morgen',
  END_OF_WEEK: 'Ende Woche',
  END_OF_NEXT_WEEK: 'Ende nächster Woche',
  END_OF_MONTH: 'Ende Monat',
}

/** Frist einer Serienaufgabe in Kalendertagen nach Beginn des Vorkommens. */
export const SERIES_DEADLINE_OFFSETS = [0, 1, 3, 7] as const

export function seriesDeadlineLabel(days: number): string {
  if (days === 0) return 'Am selben Tag'
  if (days === 7) return '+1 Woche'
  return days === 1 ? '+1 Tag' : `+${days} Tage`
}

/**
 * Der letzte Tag, an dem die Aufgabe fertig sein soll. «Ende Woche» ist der
 * Sonntag dieser Woche (am Sonntag selbst: heute), «Ende Monat» der letzte
 * Tag des laufenden Monats.
 */
export function quickDeadlineDate(answer: DeadlineQuickAnswer, today: PlainDate): PlainDate {
  switch (answer) {
    case 'TODAY':
      return today
    case 'TOMORROW':
      return addPlainDays(today, 1)
    case 'END_OF_WEEK':
      return addPlainDays(today, 7 - plainWeekday(today))
    case 'END_OF_NEXT_WEEK':
      return addPlainDays(today, 14 - plainWeekday(today))
    case 'END_OF_MONTH': {
      const year = Number(today.slice(0, 4))
      const month = Number(today.slice(5, 7))
      const first = plainDateOf(month === 12 ? year + 1 : year, month === 12 ? 1 : month + 1, 1)!
      return addPlainDays(first, -1)
    }
  }
}

/** `latestEndAt` für einen letzten Tag: die exklusive Grenze (Mitternacht danach). */
export function deadlineBoundary(lastDay: PlainDate, zone: string = APP_TIMEZONE): Date {
  return endOfLocalDayExclusive(lastDay, zone)
}

/**
 * Die Frist eines Serienvorkommens: `dueOffsetDays` Kalendertage nach dem Tag
 * seines Beginns, als exklusive Grenze — dieselbe Rechnung wie beim
 * Nachfolger (`nextAfterCompletion`).
 */
export function seriesDeadlineBoundary(
  occurrenceStart: Date,
  dueOffsetDays: number,
  zone: string = APP_TIMEZONE,
): Date {
  return endOfLocalDayExclusive(seriesDeadlineDay(occurrenceStart, dueOffsetDays, zone), zone)
}

/** Der letzte Tag eines Serienvorkommens mit `dueOffsetDays` (für das Datumsfeld). */
export function seriesDeadlineDay(
  occurrenceStart: Date,
  dueOffsetDays: number,
  zone: string = APP_TIMEZONE,
): PlainDate {
  return addPlainDays(localDateOf(occurrenceStart, zone), dueOffsetDays)
}
