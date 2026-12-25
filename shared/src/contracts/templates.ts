import { z } from 'zod'
import { AUTOMATION_ENTITY_TYPES } from '../automation/fields.js'
import { eventWritableFields } from './events.js'
import { nameSchema } from './catalog.js'
import { MAX_TASK_PLACES, taskWritableFields, waitMinutesSchema } from './tasks.js'
import { placeNotNeededSchema, taskNotNeededSchema } from './completeness.js'

/**
 * Vorlagen: Feld-Vorbefüllung eines Objekts, bei Aufgaben samt Schritten.
 *
 * Keine relativen Ankerdaten, keine Platzhalter, keine Zweige: eine Vorlage ist
 * ein halb ausgefülltes Formular, kein Programm.
 *
 * Die Werte liegen in `template_items` als Nutzlast. Element 0 ist die Wurzel,
 * das Objekt selbst; danach kommen die Schritte in ihrer Reihenfolge
 * (`docs/entwurf-mehrteilige-aufgaben.md`, 6.5). Schritte entstehen nur aus
 * einer Aufgabe (`templateFromEntitySchema`), nicht über Anlegen oder Ändern.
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

/** So viele Schritte fasst eine Vorlage. */
export const TEMPLATE_MAX_STEPS = 30

/**
 * Ein Schritt einer Vorlage. Ohne Daten, Status, Zuständigkeit und Tags; von
 * den Abhängigkeiten nur «nach vorherigem», keine Zweige. Beim ersten Schritt
 * gibt es keinen vorherigen (`templateSteps`).
 */
export const stepTemplatePayloadSchema = z
  .object({
    title: taskWritableFields.title,
    descriptionMd: taskWritableFields.descriptionMd,
    estimatedDurationMinutes: taskWritableFields.estimatedDurationMinutes,
    placeIds: z.array(z.string()).max(MAX_TASK_PLACES).optional(),
    /** Beginnt erst, wenn der Schritt davor erledigt ist. */
    afterPrevious: z.boolean().default(false),
    /** So lange nach dessen Abschluss; nur mit `afterPrevious`. */
    waitMinutesAfterPrevious: waitMinutesSchema.default(null),
  })
  .refine((step) => step.afterPrevious || step.waitMinutesAfterPrevious === null, {
    path: ['waitMinutesAfterPrevious'],
    message: 'Eine Wartezeit gibt es nur nach dem vorherigen Schritt.',
  })
export type StepTemplatePayload = z.infer<typeof stepTemplatePayloadSchema>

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
  /** 0 ist die Wurzel, 1 bis n sind die Schritte. */
  position: z.number(),
  /** `null` bei der Wurzel, bei einem Schritt deren Id. */
  parentItemId: z.string().nullable(),
  entityType: templateEntityTypeSchema,
  payload: z.record(z.string(), z.unknown()),
})
export type TemplateItemDto = z.infer<typeof templateItemSchema>

export const templateSchema = z.object({
  id: z.string(),
  entityType: templateEntityTypeSchema,
  name: z.string(),
  description: z.string().nullable(),
  /** Zuerst die Wurzel, danach die Schritte (`templateSteps`). */
  items: z.array(templateItemSchema),
  /** Wie viele nicht gelöschte Regeln diese Vorlage benutzen. */
  usedByRuleCount: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type TemplateDto = z.infer<typeof templateSchema>

/** Die Schritte einer Vorlage in ihrer Reihenfolge; leer ohne Schritte. */
export function templateSteps(template: Pick<TemplateDto, 'items'>): StepTemplatePayload[] {
  return template.items
    .filter((item) => item.parentItemId !== null)
    .sort((a, b) => a.position - b.position)
    .map((item, index) => readTemplateStep(item.payload, index === 0))
}

/**
 * Liest einen gespeicherten Schritt nachsichtig: Fehlt ein Feld oder passt es
 * nicht, gilt seine Vorgabe, und der Rest der Vorlage bleibt brauchbar.
 */
export function readTemplateStep(
  payload: Record<string, unknown>,
  isFirst: boolean,
): StepTemplatePayload {
  const fields = stepTemplatePayloadSchema.shape
  const read = <T>(schema: z.ZodType<T>, value: unknown, fallback: T): T => {
    const result = schema.safeParse(value)
    return value !== undefined && result.success ? result.data : fallback
  }
  const afterPrevious = !isFirst && read(fields.afterPrevious, payload.afterPrevious, false)
  return {
    title: read(fields.title, payload.title, 'Schritt'),
    descriptionMd: read(fields.descriptionMd, payload.descriptionMd, null),
    estimatedDurationMinutes: read(
      fields.estimatedDurationMinutes,
      payload.estimatedDurationMinutes,
      null,
    ),
    placeIds: read(fields.placeIds, payload.placeIds, []),
    afterPrevious,
    waitMinutesAfterPrevious: afterPrevious
      ? read(fields.waitMinutesAfterPrevious, payload.waitMinutesAfterPrevious, null)
      : null,
  }
}

/**
 * Anlegen und Ändern tragen nur die Nutzlast der Wurzel. Beim Ändern bleiben
 * die Schritte stehen; neu gesetzt werden sie, indem man eine Aufgabe unter
 * derselben Vorlage speichert (`replaceTemplateId`).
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

/** Aus einem bestehenden Objekt eine Vorlage machen, bei Aufgaben samt Schritten. */
export const templateFromEntitySchema = z.object({
  entityType: templateEntityTypeSchema,
  entityId: z.string(),
  name: nameSchema.max(200, 'Der Name darf höchstens 200 Zeichen haben.'),
  /**
   * Diese Vorlage überschreiben statt eine neue anzulegen. Ihre Id bleibt, damit
   * Regeln und Aufgaben weiter auf sie zeigen. Die Oberfläche fragt vorher; den
   * Anlass gibt ihr das 409 `TEMPLATE_NAME_TAKEN` mit `templateId` und `stepCount`.
   */
  replaceTemplateId: z.string().optional(),
})
export type TemplateFromEntityRequest = z.infer<typeof templateFromEntitySchema>
