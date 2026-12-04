/**
 * Dauerangaben aus der Konfiguration: `15m`, `30d`, `12h`, `900s`, `250ms`
 * oder eine reine Zahl (= Sekunden).
 *
 * Bewusst klein gehalten und selbst implementiert: die üblichen Pakete dafür
 * akzeptieren viel mehr Schreibweisen als hier erwünscht ist, und eine
 * stillschweigend anders interpretierte Token-Laufzeit ist ein
 * Sicherheitsproblem, kein Komfortproblem.
 */

const UNIT_MS = {
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
} as const

export type DurationUnit = keyof typeof UNIT_MS

const PATTERN = /^(\d+)(ms|s|m|h|d)?$/

export class InvalidDurationError extends Error {
  constructor(input: string) {
    super(`Ungültige Dauerangabe: ${JSON.stringify(input)}. Erwartet z.B. 15m, 30d, 900s oder 900.`)
    this.name = 'InvalidDurationError'
  }
}

/** Wandelt eine Dauerangabe in Millisekunden. Wirft bei ungültiger Eingabe. */
export function parseDurationMs(input: string): number {
  const match = PATTERN.exec(input.trim())
  if (!match) throw new InvalidDurationError(input)

  const amount = Number(match[1])
  // Ohne Einheit sind es Sekunden — das ist die Konvention bei TTL-Werten.
  const unit = (match[2] ?? 's') as DurationUnit

  if (!Number.isSafeInteger(amount)) throw new InvalidDurationError(input)
  return amount * UNIT_MS[unit]
}

/** Wandelt eine Dauerangabe in Sekunden, abgerundet. */
export function parseDurationSeconds(input: string): number {
  return Math.floor(parseDurationMs(input) / 1000)
}

/** Zeitpunkt, der um die angegebene Dauer in der Zukunft liegt. */
export function addDuration(from: Date, input: string): Date {
  return new Date(from.getTime() + parseDurationMs(input))
}
