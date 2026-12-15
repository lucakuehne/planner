import { z } from 'zod'
import { AUTOMATION_ENTITY_TYPES } from '../automation/fields.js'
import { eventWritableFields } from './events.js'
import { nameSchema } from './catalog.js'
import { MAX_TASK_PLACES, taskWritableFields } from './tasks.js'
import { placeNotNeededSchema, taskNotNeededSchema } from './completeness.js'

/**
 * Vorlagen: Feld-Vorbefüllung **eines** Objekts.
 *
 * Mehr nicht — keine Abläufe, keine relativen Ankerdaten, keine Platzhalter.
 * So steht es im Plan, und so bleibt eine Vorlage verständlich: sie ist ein
 * halb ausgefülltes Formular, kein Programm.
 *
 * Die Tabelle `template_items` gibt es trotzdem schon, und die Werte liegen
 * dort als Nutzlast und nicht als Spaltensatz. Damit wäre eine Ablaufvorlage
 * später eine Vertragsänderung und keine Datenwanderung — das meint der Plan
 * mit „das Datenmodell soll es nicht verbauen".
 */

export const templateEntityTypeSchema = z.enum(AUTOMATION_ENTITY_TYPES as ['TASK', 'EVENT'])

/**
 * Was eine Aufgaben-Vorlage vorbefüllen darf.
 *
 * Ohne Elternaufgabe (eine Vorlage weiss nicht, wo sie eingehängt wird) und
 * ohne Wiederholung (eine Vorlage, die Ketten anlegt, wäre ein Ablauf).
 *
 * **Ohne Daten und ohne Status.** Ein fester Termin in einer Vorlage wäre
 * beim zweiten Gebrauch falsch — wie bei Termin-Vorlagen setzt ihn, wer die
 * Aufgabe anlegt (oder eine Regel mit einem Ausdruck wie `today + 6w`). Eine
 * neue Aufgabe beginnt im ersten offenen Status; eine Vorlage, die das
 * Status-Set nicht kennt, soll ihn nicht vorwegnehmen.
 */
export const taskTemplatePayloadSchema = z
  .object(taskWritableFields)
  .partial()
  .omit({
    parentTaskId: true,
    afterCompletion: true,
    statusId: true,
    earliestStartAt: true,
    latestStartAt: true,
    latestEndAt: true,
  })
  .extend({
    /** Mögliche Orte («Auto waschen» mit beiden Waschstrassen; Entwurf Orte, 8). */
    placeIds: z.array(z.string()).max(MAX_TASK_PLACES).optional(),
    /** «Nicht nötig» (Vervollständigen): «Coiffeur anrufen» braucht keinen Ort (Entwurf Orte, 8). */
    notNeeded: taskNotNeededSchema.optional(),
  })

/** Was eine Termin-Vorlage vorbefüllen darf. Ohne feste Zeiten: die setzt, wer den Termin anlegt. */
export const eventTemplatePayloadSchema = z
  .object(eventWritableFields)
  .partial()
  .omit({
    startsAt: true,
    endsAt: true,
    startDate: true,
    endDate: true,
    reminderOffsets: true,
  })
  .extend({
    /** Der Ort aus der Ortsliste; `location` trägt seinen Namen (Entwurf Orte, 8). */
    placeId: z.string().nullable().optional(),
    /** «Kein Ort» (Vervollständigen). */
    notNeeded: placeNotNeededSchema.optional(),
    /** Nur die Zustände vor dem Termin — ein Ausgang steht noch nicht fest. */
    status: z.enum(['PROVISIONAL', 'PLANNED']).optional(),
    /**
     * Die Länge eines Termins aus dieser Vorlage, in Minuten.
     *
     * Statt fester Zeiten: „ein Coiffeur-Termin dauert eine Stunde" ist die
     * Aussage einer Vorlage, „am Dienstag um 14 Uhr" ist sie nicht.
     */
    durationMinutes: z
      .number()
      .int()
      // Wie der Vorschlag: ein Termin ohne Länge ist keiner — und eine
      // Vorlage mit 0 liesse jede Regel, die sie benutzt, scheitern.
      .min(1)
      .max(14 * 24 * 60)
      .optional(),
  })

export type TaskTemplatePayload = z.infer<typeof taskTemplatePayloadSchema>
export type EventTemplatePayload = z.infer<typeof eventTemplatePayloadSchema>

/** Das Nutzlast-Schema zur Objektart — für den Änderungspfad, der die Art erst aus der Zeile kennt. */
export function templatePayloadSchemaFor(
  entityType: 'TASK' | 'EVENT',
): typeof taskTemplatePayloadSchema | typeof eventTemplatePayloadSchema {
  return entityType === 'TASK' ? taskTemplatePayloadSchema : eventTemplatePayloadSchema
}

export const templateItemSchema = z.object({
  id: z.string(),
  position: z.number(),
  entityType: templateEntityTypeSchema,
  payload: z.record(z.string(), z.unknown()),
})
export type TemplateItemDto = z.infer<typeof templateItemSchema>

export const templateSchema = z.object({
  id: z.string(),
  entityType: templateEntityTypeSchema,
  name: z.string(),
  description: z.string().nullable(),
  items: z.array(templateItemSchema),
  /** Wie viele nicht gelöschte Regeln diese Vorlage benutzen. */
  usedByRuleCount: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type TemplateDto = z.infer<typeof templateSchema>

/**
 * Anlegen und Ändern tragen die Nutzlast eines einzigen Objekts.
 *
 * „Genau ein Element" steht **nicht** als Bedingung in der Datenbank: eine
 * Grenze, die fachlich ist, gehört mit einer lesbaren Meldung abgewiesen und
 * nicht als Verstoss gegen einen CHECK. Und sie soll später fallen können,
 * ohne dass dafür eine Migration nötig wird.
 */
const templateHead = {
  name: nameSchema.max(200, 'Der Name darf höchstens 200 Zeichen haben.'),
  description: z.string().max(2_000).nullable().optional(),
}

export const createTemplateSchema = z.discriminatedUnion('entityType', [
  z.object({ ...templateHead, entityType: z.literal('TASK'), payload: taskTemplatePayloadSchema }),
  z.object({
    ...templateHead,
    entityType: z.literal('EVENT'),
    payload: eventTemplatePayloadSchema,
  }),
])
export type CreateTemplateRequest = z.infer<typeof createTemplateSchema>

export const updateTemplateSchema = z.object({
  name: nameSchema.max(200, 'Der Name darf höchstens 200 Zeichen haben.').optional(),
  description: z.string().max(2_000).nullable().optional(),
  /** Die Nutzlast wird als Ganzes ersetzt — ein halb geänderter Vorschlag wäre schwerer zu erklären. */
  payload: z.record(z.string(), z.unknown()).optional(),
})
export type UpdateTemplateRequest = z.infer<typeof updateTemplateSchema>

export const templateFilterSchema = z.object({
  entityType: templateEntityTypeSchema.optional(),
})
export type TemplateFilter = z.infer<typeof templateFilterSchema>

/** Aus einem bestehenden Objekt eine Vorlage machen. */
export const templateFromEntitySchema = z.object({
  entityType: templateEntityTypeSchema,
  entityId: z.string(),
  name: nameSchema.max(200, 'Der Name darf höchstens 200 Zeichen haben.'),
})
export type TemplateFromEntityRequest = z.infer<typeof templateFromEntitySchema>
