import { z } from 'zod'

/**
 * Verträge der Anmeldung.
 *
 * Diese Schemas sind die einzige Wahrheit: das Backend validiert damit,
 * das Frontend prüft damit vor dem Absenden, und die OpenAPI-Beschreibung
 * wird daraus erzeugt. Parallel gepflegte DTO-Klassen würden auseinanderdriften.
 */

/**
 * Mindestens 12 Zeichen. Die Anwendung ist öffentlich erreichbar und ein
 * Passwort ist der einzige Schutz — Länge wirkt dort mehr als
 * Zeichenklassen-Zwang, der nur zu `Sommer2026!` führt.
 */
export const passwordSchema = z
  .string()
  .min(12, 'Das Passwort muss mindestens 12 Zeichen haben.')
  .max(256, 'Das Passwort darf höchstens 256 Zeichen haben.')

export const emailSchema = z
  .string()
  .trim()
  .min(3)
  .max(320)
  .refine((v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), 'Keine gültige E-Mail-Adresse.')

export const displayNameSchema = z
  .string()
  .trim()
  .min(1, 'Der Anzeigename darf nicht leer sein.')
  .max(200)

/** Ersteinrichtung: nur zulässig, solange kein Benutzer existiert. */
export const setupRequestSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema,
})
export type SetupRequest = z.infer<typeof setupRequestSchema>

export const loginRequestSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Bitte Passwort eingeben.'),
})
export type LoginRequest = z.infer<typeof loginRequestSchema>

/** Einladung erstellen. Die E-Mail ist rein informativ, es wird nichts versandt. */
export const createInvitationRequestSchema = z.object({
  email: emailSchema.optional(),
})
export type CreateInvitationRequest = z.infer<typeof createInvitationRequestSchema>

/** Einladung einlösen — legt gleichzeitig das Konto an. */
export const redeemInvitationRequestSchema = z.object({
  token: z.string().min(16),
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema,
})
export type RedeemInvitationRequest = z.infer<typeof redeemInvitationRequestSchema>

// ── Antworten ────────────────────────────────────────────────────────────────

export const currentUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  displayName: z.string(),
  workspaceId: z.string(),
  createdAt: z.string(),
})
export type CurrentUser = z.infer<typeof currentUserSchema>

export const invitationSchema = z.object({
  id: z.string(),
  email: z.string().nullable(),
  expiresAt: z.string(),
  redeemedAt: z.string().nullable(),
  createdAt: z.string(),
})
export type InvitationDto = z.infer<typeof invitationSchema>

/**
 * Der Klartext-Link existiert genau einmal: in dieser Antwort. Danach liegt
 * nur noch der Hash in der Datenbank, ein verlorener Link ist nicht
 * wiederherstellbar und muss neu erzeugt werden.
 */
export const createdInvitationSchema = invitationSchema.extend({
  inviteUrl: z.string(),
})
export type CreatedInvitationDto = z.infer<typeof createdInvitationSchema>

/** Sagt dem Frontend, ob der Einrichtungsassistent gezeigt werden muss. */
export const setupStatusSchema = z.object({
  needsSetup: z.boolean(),
})
export type SetupStatus = z.infer<typeof setupStatusSchema>
