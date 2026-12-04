import { WEEKDAY_SHORT_DE, type ShipmentActionResultDto } from '@planner/shared'
import { weekdayOfPlain } from './procurementFormat'

/**
 * Der Text nach «Abholen/Abgeben einplanen»: angehängt an einen bestehenden
 * Gang («An den Gang am Sa angehängt») oder neu angelegt («Aufgabe
 * angelegt»). Ohne Aufgabe der übergebene Grundtext.
 *
 * Der Tag ist der Tag des Gangs (`tripDate`, wie das Backend anhängt:
 * frühester Zeitblock, sonst frühester Beginn, sonst Deadline) — nicht die
 * Deadline: ein Gang «ab Mo, bis Fr» ist der Gang am Montag.
 */
export function errandNotice(result: ShipmentActionResultDto, fallback: string): string {
  if (!result.taskId) return fallback
  if (result.taskCreated) return 'Aufgabe angelegt'
  const day = result.shipment.task?.tripDate
  if (!day) return 'An einen Gang angehängt'
  return `An den Gang am ${WEEKDAY_SHORT_DE[weekdayOfPlain(day) - 1]} angehängt`
}
