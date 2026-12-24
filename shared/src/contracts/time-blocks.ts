import { z } from 'zod'

/**
 * Zeitblöcke: wann etwas bearbeitet wird.
 *
 * Nicht zu verwechseln mit der Deadline. `latestEndAt` sagt, bis wann etwas
 * fertig sein muss; ein Zeitblock sagt, wann man es tut. Eine Aufgabe darf
 * mehrere haben.
 *
 * **Ein ausschliessender Bogen:** ein Block hängt entweder an einer Aufgabe
 * (`taskId`) oder an einer Serieninstanz (`instanceKey`). Nie an beidem, nie
 * an nichts. Der zweite Fall ist der Grund für den Bogen: eine Serieninstanz
 * in den Kalender zu ziehen darf **keine Materialisierung** auslösen — sonst
 * erzeugte jedes Ziehen eine Ausnahme, und ein späterer „ab hier"-Schnitt
 * risse die Instanz aus der Serie.
 */

const isoDateTime = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), 'Erwartet wird ein ISO-8601-Zeitstempel.')

export const timeBlockSchema = z.object({
  id: z.string(),
  /** Gesetzt, wenn der Block an einer Aufgabe hängt. */
  taskId: z.string().nullable(),
  /** Gesetzt, wenn er an einer Serieninstanz hängt. */
  instanceKey: z.string().nullable(),
  startsAt: z.string(),
  endsAt: z.string(),
  /** Aus Aufgabe oder Serienprototyp gespiegelt, damit der Kalender nicht nachladen muss. */
  title: z.string(),
  /** Der Titel der Elternaufgabe, wenn die Aufgabe ein Schritt ist. */
  parentTitle: z.string().nullable(),
  /** Die Farbe des ersten Tags (nach Name) — `null` ohne Tag, dann neutral. */
  color: z.string().nullable(),
  /** Erledigte Aufgaben behalten ihre Blöcke, werden aber blasser gezeigt. */
  isDone: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type TimeBlockDto = z.infer<typeof timeBlockSchema>

export const createTimeBlockSchema = z
  .object({
    taskId: z.string().nullable().optional(),
    /** `<seriesId>@<ISO>` — die Adresse einer Serieninstanz. */
    instanceKey: z.string().nullable().optional(),
    startsAt: isoDateTime,
    endsAt: isoDateTime,
  })
  .superRefine((value, ctx) => {
    // Der Bogen als Vertrag und nicht erst als CHECK: eine Anfrage mit beidem
    // oder mit keinem soll mit 400 abgewiesen werden und nicht mit 500 an
    // einer Datenbankbedingung scheitern.
    const hatAufgabe = Boolean(value.taskId)
    const hatInstanz = Boolean(value.instanceKey)
    if (hatAufgabe === hatInstanz) {
      ctx.addIssue({
        code: 'custom',
        path: ['taskId'],
        message: 'Ein Zeitblock gehört entweder zu einer Aufgabe oder zu einer Serieninstanz.',
      })
    }
  })
export type CreateTimeBlockRequest = z.infer<typeof createTimeBlockSchema>

/** Verschieben und Grössenänderung sind dieselbe Operation. */
export const updateTimeBlockSchema = z.object({
  startsAt: isoDateTime.optional(),
  endsAt: isoDateTime.optional(),
})
export type UpdateTimeBlockRequest = z.infer<typeof updateTimeBlockSchema>
