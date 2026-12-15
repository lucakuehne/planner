import type { EventStatus } from '../constants.js'
import type { PlanSlot } from '../procurement/plan.js'

/**
 * Der Prototyp einer Serie: die Feldwerte, aus denen jede nicht abweichende
 * Instanz entsteht.
 *
 * Alles, was **nicht** von der Zeit abhängt, steht hier — Titel, Ort, Tags,
 * Reisezeit. Wann eine Instanz liegt, sagen Regel und Anker; wie lange sie
 * dauert, ergibt sich aus dem Anker. Der Prototyp weiss von Zeit nichts, und
 * das ist der Grund, warum eine Regeländerung ihn nicht anfassen muss.
 *
 * Gespeichert wird er als `jsonb`. Eine eigene Tabelle mit denselben Spalten
 * wie `events` wäre eine zweite Wahrheit über dieselben Felder, und jede
 * Erweiterung müsste an zwei Stellen nachgezogen werden.
 */

export interface EventPrototype {
  title: string
  descriptionMd: string | null
  location: string | null
  /**
   * Der Ort aus der Ortsliste (Entwurf Orte, 5.3); `location` trägt dann
   * seinen Namen. Fehlend oder `null` heisst: freier Ort bzw. keiner.
   */
  placeId?: string | null
  /**
   * «Kein Ort · nicht mehr fragen» für die ganze Serie (Vervollständigen,
   * E13). Gerechnete Vorkommen lesen die Marke hier, Ausweichzeilen erben sie
   * beim Anlegen. Fehlend heisst keine.
   */
  notNeeded?: string[]
  isAllDay: boolean
  /** Nur bei ganztägig: über wie viele Kalendertage eine Instanz geht. */
  allDayDays: number
  travelBeforeMinutes: number
  travelAfterMinutes: number
  eventStatus: EventStatus
  blocksCapacity: boolean
  /**
   * Belegt die Instanz Zeit? Optional, weil ältere Prototypen das Feld nicht
   * kennen — fehlend heisst `true`.
   */
  busy?: boolean
  assigneeUserId: string | null
  tagIds: string[]
}

export interface TaskPrototype {
  title: string
  descriptionMd: string | null
  estimatedDurationMinutes: number | null
  assigneeUserId: string | null
  tagIds: string[]
  reminderOffsetMinutes: number | null
  /**
   * Versatz der Deadline in **Kalendertagen** ab dem Beginn der Instanz.
   *
   * Kalendertage und nicht Minuten: „drei Tage Zeit" soll über die
   * Zeitumstellung hinweg drei Tage bleiben. `null` heisst: keine Deadline.
   */
  dueOffsetDays: number | null
  /**
   * Der Laden eines wiederkehrenden Einkaufs — der Nachfolger entsteht aus
   * dem Prototyp und soll zum selben Laden gehen. Fehlend heisst `null`.
   */
  shopId?: string | null
  /**
   * Die möglichen Orte (Entwurf Orte, 5.2): der Nachfolger übernimmt sie.
   * Fehlend heisst keine.
   */
  placeIds?: string[]
  /**
   * «Ignorieren» der Serie (Vervollständigen, E13): der Nachfolger übernimmt
   * die Marken. Fehlend heisst keine.
   */
  notNeeded?: string[]
  /** Wochentag-Einrastung und Zeitblock des Nachfolgers. Fehlend heisst `null`. */
  planSlot?: PlanSlot | null
}

export type RecurrencePrototype = EventPrototype | TaskPrototype

export function isEventPrototype(value: RecurrencePrototype): value is EventPrototype {
  return 'isAllDay' in value
}
