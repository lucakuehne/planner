import {
  APP_TIMEZONE,
  isoWeekdayOf,
  localDayLengthMinutes,
  type PlainDate,
} from '../time/timezone.js'

/**
 * Wie viel Zeit an einem Wochentag zur Verfügung steht — die Tagesobergrenze
 * des Mandanten.
 */
export interface CapacitySlot {
  /** ISO-Wochentag: 1 = Montag … 7 = Sonntag. */
  weekday: number
  minutes: number
}

export interface CapacityProfile {
  slots: readonly CapacitySlot[]
}

/**
 * Die Obergrenze eines Tages — oder `null`, wenn keine hinterlegt ist.
 *
 * Der Unterschied zwischen **keiner** Grenze und einer Grenze von **null
 * Minuten** ist der ganze Punkt dieser Funktion. Wer nie ein Profil angelegt
 * hat, soll nicht an jedem Tag mit einem einzigen Termin eine
 * Überlastungswarnung sehen; wer für den Sonntag ausdrücklich null Stunden
 * einträgt, dagegen schon.
 *
 * Deshalb `null` statt `0` bei „nicht hinterlegt": eine Zahl kann diesen
 * Unterschied nicht tragen, und wer ihn einebnet, bekommt eine Warnung, die
 * nichts bedeutet — die schlimmste Sorte.
 */
export function capacityForDay(
  profile: CapacityProfile | null | undefined,
  day: PlainDate,
  zone: string = APP_TIMEZONE,
): number | null {
  if (!profile) return null

  const weekday = isoWeekdayOf(day, zone)
  const slot = profile.slots.find((entry) => entry.weekday === weekday)
  if (!slot) return null

  // An einem 23-Stunden-Tag kann man keine 24 Stunden arbeiten. Die
  // Zeitumstellung verkürzt den Sonntag im März tatsächlich — eine Obergrenze
  // darüber wäre eine Zusage, die der Kalender nicht halten kann.
  return Math.max(0, Math.min(slot.minutes, localDayLengthMinutes(day, zone)))
}
