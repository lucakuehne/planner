import { z } from 'zod'
import { COMPLETENESS_ENTITY_TYPES, COMPLETENESS_FIELDS } from '../constants.js'
import { shopKindSchema } from './procurement.js'
import { calendarOffsetSchema } from './recurrence.js'

/**
 * Vervollständigen (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 6.5,
 * Paket V1): die Zahl der unvollständigen Einträge und die Warteschlange des
 * Durchgangs. Geantwortet wird über die bestehenden PATCH-Endpunkte.
 */

export const completenessFieldSchema = z.enum(COMPLETENESS_FIELDS)
export const completenessEntityTypeSchema = z.enum(COMPLETENESS_ENTITY_TYPES)

/** «Ignorieren» einer Aufgabe: Dauer, Frist, Ort. */
export const taskNotNeededSchema = z.array(completenessFieldSchema).max(COMPLETENESS_FIELDS.length)
/** «Ignorieren» bei Terminen und Besorgungen: nur der Ort. */
export const placeNotNeededSchema = z.array(z.literal('PLACE')).max(1)

/** Die Zahl zählt **Einträge**, nicht Angaben; eine Serie zählt einmal. */
export const completenessSummarySchema = z.object({
  count: z.number(),
  tasks: z.number(),
  events: z.number(),
  items: z.number(),
})
export type CompletenessSummaryDto = z.infer<typeof completenessSummarySchema>

export const completenessPlaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: shopKindSchema,
  /** Im Papierkorb: grau, zählt aber als vorhanden (E12). */
  deleted: z.boolean(),
})
export type CompletenessPlaceDto = z.infer<typeof completenessPlaceSchema>

/**
 * Ein Eintrag der Warteschlange: genug, um die Fragen zu stellen und zu
 * zeigen, was der Eintrag schon hat — ohne das volle DTO nachzuladen.
 */
export const completenessEntrySchema = z.object({
  /**
   * Stabiler Schlüssel fürs Überspringen auf dem Gerät: `Art:id`, bei Serien
   * `Art:seriesId` (das offene Vorkommen bzw. der nächste Termin wechselt).
   */
  key: z.string(),
  entityType: completenessEntityTypeSchema,
  /**
   * Die Adresse für die Antwort (PATCH): Aufgabe, Artikel bzw. Termin — bei
   * einer Terminserie der Instanzschlüssel des nächsten Vorkommens (Antwort
   * mit Wirkungsbereich «alle»).
   */
  id: z.string(),
  seriesId: z.string().nullable(),
  title: z.string(),
  /** In der Reihenfolge der Fragen (Dauer, Frist, Ort). */
  missing: z.array(completenessFieldSchema),
  notNeeded: z.array(completenessFieldSchema),
  /** Termin: Beginn (bei Serien des nächsten Vorkommens). Aufgabe: frühestens beginnen. */
  startsAt: z.string().nullable(),
  /** Aufgabe: Frist (exklusive Grenze). */
  latestEndAt: z.string().nullable(),
  estimatedDurationMinutes: z.number().nullable(),
  /** Aufgabe: Gang-Ort und mögliche Orte; Besorgung: ihre Orte; Termin: sein Ort. */
  places: z.array(completenessPlaceSchema),
  /** Termin: der angezeigte Ort (leer, wenn er fehlt). */
  location: z.string().nullable(),
  /** Serienaufgabe: der Abstand (für die Frist «x Tage nach Beginn»). */
  afterCompletion: calendarOffsetSchema.nullable(),
  /** Die Frist folgt einer Sendung und ist gesperrt. */
  deadlineLocked: z.boolean(),
  createdAt: z.string(),
})
export type CompletenessEntryDto = z.infer<typeof completenessEntrySchema>

export const completenessQueueSchema = z.object({
  items: z.array(completenessEntrySchema),
  /** Alle unvollständigen Einträge, auch über `limit` hinaus. */
  total: z.number(),
})
export type CompletenessQueueDto = z.infer<typeof completenessQueueSchema>

/** Höchstens so viele Einträge liefert die Warteschlange auf einmal. */
export const COMPLETENESS_QUEUE_MAX = 500
