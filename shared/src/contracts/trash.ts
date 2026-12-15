import { z } from 'zod'

/**
 * Der Papierkorb über alle Objekttypen, die ihn kennen.
 *
 * In `shared`, weil Backend (Abfrage, Pfadparameter) und Frontend
 * (Beschriftung, Pfad beim Wiederherstellen) dieselbe Liste brauchen — eine
 * zweite Liste im Frontend vergässe den nächsten neuen Typ.
 */
export const TRASH_ENTITY_TYPES = ['TASK', 'EVENT', 'PROCUREMENT_ITEM', 'SHIPMENT', 'SHOP'] as const
export type TrashEntityType = (typeof TRASH_ENTITY_TYPES)[number]

/** Der Pfadteil in `/trash/:entityType/:entityId`. */
export const TRASH_PATHS = {
  TASK: 'tasks',
  EVENT: 'events',
  PROCUREMENT_ITEM: 'items',
  SHIPMENT: 'shipments',
  SHOP: 'shops',
} as const satisfies Record<TrashEntityType, string>
export type TrashPath = (typeof TRASH_PATHS)[TrashEntityType]

/** Pfad oder Typname, Gross/Klein egal — `null` bei allem anderen. */
export function trashEntityTypeOfPath(path: string): TrashEntityType | null {
  const wanted = path.trim().toLowerCase()
  for (const type of TRASH_ENTITY_TYPES) {
    if (TRASH_PATHS[type] === wanted || type.toLowerCase() === wanted) return type
  }
  return null
}

export const trashEntrySchema = z.object({
  entityType: z.enum(TRASH_ENTITY_TYPES),
  entityId: z.string(),
  title: z.string(),
  /** Farbe des ersten Tags nach Name, `null` ohne Tag. */
  color: z.string().nullable(),
  deletedAt: z.string(),
  /** Wann der Eintrag endgültig verschwindet. */
  purgeAt: z.string(),
  /** Zusatz für Unteraufgaben: sie kamen mit dem Elternteil mit. */
  parentTitle: z.string().nullable(),
  /**
   * Nur Orte: wo der Ort noch steht (offene Aufgaben als möglicher Ort oder
   * Gang-Ort, künftige Termine, offene Besorgungen und Sendungen, laufende
   * Serien von Terminen und Aufgaben über ihren Prototyp). Dort zählt
   * er weiter als vorhanden und erscheint grau (Entwurf Orte, E12); sonst `null`.
   */
  placeUsage: z
    .object({
      tasks: z.number(),
      events: z.number(),
      items: z.number(),
      shipments: z.number(),
      series: z.number(),
    })
    .nullable(),
})
export type TrashEntryDto = z.infer<typeof trashEntrySchema>
export type TrashPlaceUsage = NonNullable<TrashEntryDto['placeUsage']>
