import { z } from 'zod'
import { NOTIFICATION_LINK_TYPES } from '../constants.js'
import { procurementSummarySchema } from './procurement.js'

/**
 * Das Benachrichtigungszentrum.
 *
 * Eine Benachrichtigung gehört **genau einer Person** — Erinnerungen gehen an
 * die zuständige Person, das Briefing an den, der es eingeschaltet hat, der
 * Regel-Hinweis an die Mitglieder des Arbeitsbereichs, dem die Regel gehört.
 * Kein E-Mail-Versand, kein Push: angezeigt wird in der Anwendung.
 */
export const NOTIFICATION_KINDS = ['REMINDER', 'BRIEFING', 'RULE_NOTICE'] as const
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]

/** Wohin ein Klick führt — ein Objekt, dessen Dialog sich öffnet. */
export const notificationLinkSchema = z.object({
  entityType: z.enum(NOTIFICATION_LINK_TYPES),
  /** Bei einer Serieninstanz der Instanzschlüssel, sonst die Zeilen-Id. */
  entityId: z.string(),
})
export type NotificationLink = z.infer<typeof notificationLinkSchema>

/** Was das Morgen-Briefing festhält — die Lage beim Erstellen, nicht live. */
export const briefingPayloadSchema = z.object({
  date: z.string(),
  events: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      startsAt: z.string(),
      isAllDay: z.boolean(),
    }),
  ),
  eventCount: z.number(),
  /** `parentTitle` (Schritte) fehlt in Briefings von vor dieser Funktion. */
  dueTasks: z.array(
    z.object({ id: z.string(), title: z.string(), parentTitle: z.string().nullable().optional() }),
  ),
  dueCount: z.number(),
  /** Bereit nach einer Wartezeit und nicht schon fällig. Fehlt in älteren Briefings. */
  readyTasks: z
    .array(z.object({ id: z.string(), title: z.string(), parentTitle: z.string().nullable() }))
    .optional(),
  readyCount: z.number().optional(),
  overdueTasks: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      parentTitle: z.string().nullable().optional(),
      date: z.string(),
    }),
  ),
  overdueCount: z.number(),
  occupiedMinutes: z.number(),
  /** `null`: keine Kapazität hinterlegt — dann gibt es keine Auslastung, nur verplante Zeit. */
  capacityMinutes: z.number().nullable(),
  isOverloaded: z.boolean(),
  /** Die Besorgen-Lage. Fehlt in Briefings von vor dieser Funktion. */
  procurement: procurementSummarySchema.nullable().optional(),
})
export type BriefingPayload = z.infer<typeof briefingPayloadSchema>

export const notificationSchema = z.object({
  id: z.string(),
  kind: z.enum(NOTIFICATION_KINDS),
  title: z.string(),
  body: z.string().nullable(),
  link: notificationLinkSchema.nullable(),
  /** Nur beim Briefing. */
  briefing: briefingPayloadSchema.nullable(),
  readAt: z.string().nullable(),
  createdAt: z.string(),
})
export type NotificationDto = z.infer<typeof notificationSchema>

export const notificationPageSchema = z.object({
  items: z.array(notificationSchema),
  nextCursor: z.string().nullable(),
})
export type NotificationPageDto = z.infer<typeof notificationPageSchema>

export const notificationFilterSchema = z.object({
  /** Nur ungelesene. */
  unread: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().max(200).optional(),
})
export type NotificationFilter = z.infer<typeof notificationFilterSchema>

export const unreadCountSchema = z.object({ unread: z.number() })
export type UnreadCountDto = z.infer<typeof unreadCountSchema>

export const markAllReadResultSchema = z.object({ marked: z.number() })
export type MarkAllReadResultDto = z.infer<typeof markAllReadResultSchema>
