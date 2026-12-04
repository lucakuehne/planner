import { z } from 'zod'
import { WORKSPACE_ROLES } from '../constants.js'
import { nameSchema } from './catalog.js'

/**
 * Der Mandant — ein getrennter Datenbereich.
 *
 * Alles, was jemand plant, gehört genau einem Mandanten: Aufgaben, Termine,
 * Tags, das Status-Set, die Arbeitszeit, Regeln und Vorlagen. Daten zweier
 * Mandanten mischen sich nie.
 *
 * **Vorbereitet für mehrere, gebaut für einen.** Eine Person kann technisch
 * Mitglied mehrerer Mandanten sein, und die Sitzung weiss, in welchem sie
 * gerade arbeitet (`workspaceId` in `/auth/me`). Heute hat jede Person genau
 * einen, und es gibt keinen Umschalter. Die Liste aller Mandanten liefert der
 * Server trotzdem schon — ein Umschalter braucht später nur eine Oberfläche.
 *
 * Im Code heisst der Mandant weiterhin `workspace`: eine Umbenennung durch
 * alle Tabellen brächte viel Unruhe und keinen Nutzen.
 */
export const workspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  timezone: z.string(),
  /** Die eigene Rolle in diesem Mandanten. */
  role: z.enum(WORKSPACE_ROLES),
  /** Der Mandant, in dem die Sitzung gerade arbeitet. */
  isCurrent: z.boolean(),
})
export type WorkspaceDto = z.infer<typeof workspaceSchema>

export const updateWorkspaceSchema = z.object({
  name: nameSchema.max(100, 'Der Name darf höchstens 100 Zeichen haben.'),
})
export type UpdateWorkspaceRequest = z.infer<typeof updateWorkspaceSchema>
