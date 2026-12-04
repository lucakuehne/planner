/**
 * Die Uhr des Diktat-Moduls, als Provider austauschbar.
 *
 * Tests setzen eine feste Uhr ein («heute» ist Mi 02.12.2026) und ein
 * `sleep`, das sofort zurückkehrt (die Wiederholung nach 2 s, 4.5).
 */
export const DICTATION_CLOCK = Symbol('DICTATION_CLOCK')

export interface DictationClock {
  now(): Date
  sleep(ms: number): Promise<void>
}

export const systemDictationClock: DictationClock = {
  now: () => new Date(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}
