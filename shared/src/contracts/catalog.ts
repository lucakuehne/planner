import { z } from 'zod'
import { STATUS_CATEGORIES } from '../constants.js'

/**
 * Was ein Mandant an Ordnung mitbringt: Status und Tags.
 *
 * Projekte gibt es nicht mehr. Ein Mandant ist ein getrennter Datenbereich;
 * darin ordnen Tags (mit Farbe) — frei und mehrfach —, und genau ein
 * Status-Set gilt für alle Aufgaben.
 */

/** Hex-Farbe, wie sie Status und Tags tragen. */
export const colorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Erwartet wird eine Farbe im Format #RRGGBB.')

export const nameSchema = z
  .string()
  .trim()
  .min(1, 'Der Name darf nicht leer sein.')
  .max(200, 'Der Name darf höchstens 200 Zeichen haben.')

// ── Status ───────────────────────────────────────────────────────────────────

export const statusCategorySchema = z.enum(STATUS_CATEGORIES)

/**
 * Ein Status innerhalb eines Sets.
 *
 * Name und Farbe sind frei, die **Kategorie ist Pflicht** — sie ist das, worauf
 * Ansichten, Filter, Regeln und die Statussperre arbeiten.
 */
export const statusSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
  category: statusCategorySchema,
  sortOrder: z.number(),
})
export type StatusDto = z.infer<typeof statusSchema>

export const statusInputSchema = z.object({
  /** Beim Aktualisieren eines Sets: vorhandene Status behalten ihre Id. */
  id: z.string().optional(),
  name: nameSchema,
  color: colorSchema,
  category: statusCategorySchema,
})
export type StatusInput = z.infer<typeof statusInputSchema>

// ── Status-Set ───────────────────────────────────────────────────────────────

/** Das eine Status-Set des Mandanten — es gilt für alle Aufgaben. */
export const statusSetSchema = z.object({
  id: z.string(),
  name: z.string(),
  statuses: z.array(statusSchema),
})
export type StatusSetDto = z.infer<typeof statusSetSchema>

/**
 * Die Reihenfolge im Array ist die Anzeigereihenfolge; `sortOrder` wird daraus
 * abgeleitet. Das erspart der Oberfläche das Verwalten von Sortierzahlen.
 */
export const statusSetInputSchema = z.object({
  name: nameSchema,
  statuses: z.array(statusInputSchema).min(1).max(20),
})
export type StatusSetInput = z.infer<typeof statusSetInputSchema>

// ── Tags ─────────────────────────────────────────────────────────────────────

/**
 * Freie Labels, mehrfach zuweisbar, gültig für Aufgaben **und** Termine.
 *
 * Die Ordnung des Mandanten: Tags filtern, gruppieren und färben. Ein Objekt
 * trägt die Farbe seines ersten Tags (nach Name); ohne Tag bleibt es neutral.
 */
export const tagSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
  taskCount: z.number(),
  eventCount: z.number(),
})
export type TagDto = z.infer<typeof tagSchema>

export const createTagSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Der Tag-Name darf nicht leer sein.')
    .max(50, 'Ein Tag-Name darf höchstens 50 Zeichen haben.'),
  color: colorSchema.optional(),
})
export type CreateTagRequest = z.infer<typeof createTagSchema>

export const updateTagSchema = createTagSchema.partial()
export type UpdateTagRequest = z.infer<typeof updateTagSchema>
