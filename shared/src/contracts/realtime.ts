import { z } from 'zod'

/**
 * Was über die Live-Verbindung zum Browser geht.
 *
 * **Nie Nutzdaten, nur der Zeiger.** Wer mehr braucht, holt es über die
 * normale Schnittstelle — dann greift derselbe Berechtigungsweg wie überall.
 * Ein zweiter Lesepfad mit einer zweiten Rechteprüfung hiesse, dass eine der
 * beiden irgendwann vergessen wird.
 */
export const REALTIME_ENTITY_TYPES = [
  'TASK',
  'EVENT',
  'TIME_BLOCK',
  'PENDING_CONFIRMATION',
  'AUTOMATION_RUN',
  'NOTIFICATION',
  'SHIPMENT',
  'PROCUREMENT_ITEM',
  'SHOP',
] as const
export type RealtimeEntityType = (typeof REALTIME_ENTITY_TYPES)[number]

export const REALTIME_OPS = ['created', 'updated', 'deleted', 'offered', 'notify'] as const
export type RealtimeOp = (typeof REALTIME_OPS)[number]

export const realtimeEventSchema = z
  .object({
    entity_type: z.enum(REALTIME_ENTITY_TYPES),
    entity_id: z.string(),
    op: z.enum(REALTIME_OPS),
    workspace_id: z.string(),
    /** Nur bei einem Auftrag, der genau diesem Browsertab gilt. */
    session_id: z.string().optional(),
  })
  .strict()
export type RealtimeEvent = z.infer<typeof realtimeEventSchema>

/** Die erste Nachricht nach dem Verbinden: welche Sitzung der Tab hat. */
export const sseHelloSchema = z.object({
  sessionId: z.string(),
  /** Wechselt mit jedem Serverstart — daran erkennt der Client, dass er neu laden muss. */
  bootId: z.string(),
})
export type SseHello = z.infer<typeof sseHelloSchema>
