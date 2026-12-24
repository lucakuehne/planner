import { describeWait, MAX_WAIT_MINUTES } from '@planner/shared'

/**
 * Die Wartezeit nach einem Vorgänger im Auswahlfeld (`WaitPicker.vue`):
 * Schnellwahl und freie Eingabe als Zahl mit Einheit.
 */
const QUICK_WAITS = [30, 60, 90, 120]

export const WAIT_UNITS = [
  { minutes: 1, label: 'Minuten' },
  { minutes: 60, label: 'Stunden' },
  { minutes: 1440, label: 'Tage' },
] as const

export interface WaitOption {
  minutes: number | null
  label: string
}

/** «keine», die Schnellwahl und der jetzige Wert, falls er davon abweicht. */
export function waitOptions(current: number | null): WaitOption[] {
  const minutes = [...QUICK_WAITS]
  if (current !== null && !minutes.includes(current)) minutes.push(current)
  minutes.sort((a, b) => a - b)
  return [
    { minutes: null, label: 'keine' },
    ...minutes.map((value) => ({ minutes: value, label: describeWait(value) })),
  ]
}

/** Die freie Eingabe in Minuten, oder was daran nicht geht. «1,5» Stunden sind 90 Minuten. */
export function parseWait(
  amount: string,
  unitMinutes: number,
): { minutes: number } | { error: string } {
  const text = amount.trim().replace(',', '.')
  if (!/^-?\d+(\.\d+)?$/.test(text)) return { error: 'Bitte eine Zahl eingeben.' }
  const exact = Number(text) * unitMinutes
  if (exact < 1 || exact > MAX_WAIT_MINUTES) return { error: 'Zwischen 1 Minute und 7 Tagen.' }
  const minutes = Math.round(exact)
  // 1,1 Stunden rechnet der Computer als 66,00000000000001 Minuten.
  if (Math.abs(exact - minutes) > 1e-6) return { error: 'Das ergibt keine ganzen Minuten.' }
  return { minutes }
}

/** Ein bestehender Wert als Vorgabe der freien Eingabe, in der grössten glatten Einheit. */
export function splitWait(minutes: number | null): { amount: string; unitMinutes: number } {
  if (minutes === null) return { amount: '', unitMinutes: 1 }
  const unit = [...WAIT_UNITS].reverse().find((entry) => minutes % entry.minutes === 0)!
  return { amount: String(minutes / unit.minutes), unitMinutes: unit.minutes }
}
