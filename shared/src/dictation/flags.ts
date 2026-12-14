import type {
  DictationDraft,
  DictationShipmentKind,
  DictationShopRef,
  DictationFlag,
  DictationFlagCode,
  DictationFlagField,
  DictationFlagLevel,
} from '../contracts/dictation.js'
import type { PlainDate } from '../time/timezone.js'

/**
 * Interne Helfer für die Marken einer Karte. Bewusst nicht in
 * `shared/src/index.ts`: Nur die Diktat-Module brauchen sie.
 */

export interface FlagMark {
  level: DictationFlagLevel
  code: DictationFlagCode
  detail: string | null
}

const DETAIL_MAX = 200

function clipDetail(detail: string | null): string | null {
  if (detail === null) return null
  const points = Array.from(detail)
  return points.length <= DETAIL_MAX ? detail : `${points.slice(0, DETAIL_MAX - 1).join('')}…`
}

/**
 * Hängt eine Marke an, ohne sie doppelt zu setzen: INVALID nur einmal je Feld
 * und Code (Regel 14), die übrigen nur einmal je Feld, Code und Zusatz.
 */
export function addFlag(
  flags: DictationFlag[],
  field: DictationFlagField,
  mark: FlagMark,
): DictationFlag[] {
  const detail = clipDetail(mark.detail)
  const exists = flags.some(
    (f) =>
      f.field === field &&
      f.code === mark.code &&
      f.level === mark.level &&
      (mark.level === 'INVALID' || f.detail === detail),
  )
  if (exists) return flags
  return [...flags, { field, level: mark.level, code: mark.code, detail }]
}

export function addFlags(
  flags: DictationFlag[],
  fields: readonly DictationFlagField[],
  marks: readonly FlagMark[],
): DictationFlag[] {
  let next = flags
  for (const field of fields) for (const mark of marks) next = addFlag(next, field, mark)
  return next
}

/**
 * Eine INVALID-Marke, die `validateDraft` nicht aus dem Stand ableiten kann,
 * weil der Wert, um den es geht, verworfen wurde: «dieses Datum gibt es
 * nicht» und jede INVALID-Marke mit Zusatz (etwa ein geleertes
 * richtungsfremdes Sendungsdatum oder ein geleertes Ende vor dem Beginn).
 * Sie bleibt, bis das Feld bearbeitet wird.
 */
export function isStickyInvalid(flag: DictationFlag): boolean {
  return flag.level === 'INVALID' && (flag.code === 'INVALID_DATE' || flag.detail !== null)
}

/** Rot: verhindert das Übernehmen. */
export function isRedFlag(flag: DictationFlag): boolean {
  return flag.level === 'INVALID' || flag.level === 'PAST'
}

/** Die Datumsfelder eines Entwurfs, mit ihrem Wert. */
export function draftDates(draft: DictationDraft): Array<[DictationFlagField, PlainDate | null]> {
  switch (draft.kind) {
    case 'TASK':
      return [
        ['fromDate', draft.fromDate],
        ['dueDate', draft.dueDate],
      ]
    case 'EVENT':
      return [
        ['date', draft.date],
        ['endDate', draft.endDate],
      ]
    case 'ITEM':
      return [['neededBy', draft.neededBy]]
    case 'SHIPMENT':
      return [
        ['expectedOn', draft.expectedOn],
        ['pickupUntil', draft.pickupUntil],
        ['sendBy', draft.sendBy],
      ]
    default:
      return []
  }
}

/** Kürzt auf `max` Codepunkte; meldet, ob gekürzt wurde. */
export function clipText(text: string, max: number): { text: string; clipped: boolean } {
  const points = Array.from(text)
  if (points.length <= max) return { text, clipped: false }
  return { text: points.slice(0, max).join('').trimEnd(), clipped: true }
}

/** Zeilen zu einem Text; leer ergibt `null`. */
export function joinLines(lines: ReadonlyArray<string | null | undefined>): string | null {
  const kept = lines.map((line) => (line ?? '').trim()).filter((line) => line !== '')
  return kept.length === 0 ? null : kept.join('\n')
}

/** Wie beim Anlegen von Hand: «liegt bereit» immer, Rücksendung und Versand nur mit Abgabeort. */
export function planTaskOf(
  type: DictationShipmentKind | null,
  pickupPlace: DictationShopRef | null,
): boolean {
  if (type === 'READY') return true
  return (type === 'RETURN' || type === 'SEND') && pickupPlace !== null
}
