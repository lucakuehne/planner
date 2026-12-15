import { z } from 'zod'
import { actionConfigSchema, describeAction, type ActionConfig } from '../automation/actions.js'
import { AUTOMATION_ENTITY_TYPES } from '../automation/fields.js'
import { conditionTreeSchema, type ConditionNode } from '../automation/schemas.js'
import {
  AUTOMATION_TRIGGERS,
  describeTrigger,
  isTimeTrigger,
  RUN_STOP_REASONS,
  triggerConfigSchema,
  type AutomationTrigger,
  type TriggerConfig,
} from '../automation/triggers.js'
import { wallClockOf } from '../time/wall-clock.js'
import { APP_TIMEZONE } from '../time/timezone.js'
import { placeNotNeededSchema } from './completeness.js'
import { eventWritableFields } from './events.js'
import { nameSchema } from './catalog.js'

/**
 * Die Verträge der Automatisierung: Regeln, Protokoll, „Zu bestätigen".
 */

const entityTypeSchema = z.enum(AUTOMATION_ENTITY_TYPES as ['TASK', 'EVENT'])

/**
 * Wo eine Regel gilt.
 *
 * `GLOBAL` heisst: überall im Mandanten. `OBJECT` ist die „Verkettung am
 * Objekt" — keine zweite Mechanik, sondern dieselbe Regel mit engem
 * Geltungsbereich. Zwei Bedienwege, ein Datenmodell.
 */
export const RULE_SCOPES = ['GLOBAL', 'OBJECT'] as const
export type RuleScope = (typeof RULE_SCOPES)[number]

// ── Regeln ───────────────────────────────────────────────────────────────────

export const automationActionSchema = z.object({
  id: z.string(),
  position: z.number(),
  config: actionConfigSchema,
})
export type AutomationActionDto = z.infer<typeof automationActionSchema>

export const automationRuleSchema = z.object({
  id: z.string(),
  scope: z.enum(RULE_SCOPES),
  /** Bei `OBJECT`: das Objekt, an dem die Regel hängt. */
  targetEntityId: z.string().nullable(),
  targetEntityTitle: z.string().nullable(),
  entityType: entityTypeSchema,
  name: z.string(),
  enabled: z.boolean(),
  triggerConfig: triggerConfigSchema,
  conditionTree: conditionTreeSchema,
  /**
   * Darf eine Änderung, die selbst von einer Regel stammt, diese Regel
   * auslösen? Vorgabe **nein** — sonst genügen zwei vernünftige Regeln für
   * einen Kreis.
   */
  reactToAutomation: z.boolean(),
  actions: z.array(automationActionSchema),
  sortOrder: z.number(),
  /** Der Satz „Wenn … dann …", serverseitig aus derselben Beschreibung gebaut. */
  summary: z.string(),
  /** Aufeinanderfolgende Fehlschläge — ab fünf schaltet sich die Regel ab. */
  consecutiveFailures: z.number(),
  lastError: z.string().nullable(),
  lastRunAt: z.string().nullable(),
  /** Ausgeführte Läufe der letzten 24 Stunden — Blockaden zählen nicht mit. */
  runCount24h: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type AutomationRuleDto = z.infer<typeof automationRuleSchema>

/** Eine Aktion beim Speichern: mit `id`, wenn sie schon existiert. */
export const automationActionInputSchema = z.object({
  id: z.string().optional(),
  config: actionConfigSchema,
})

const ruleWritable = {
  name: nameSchema.max(200, 'Der Name darf höchstens 200 Zeichen haben.'),
  enabled: z.boolean().optional(),
  scope: z.enum(RULE_SCOPES),
  targetEntityId: z.string().nullable().optional(),
  entityType: entityTypeSchema,
  triggerConfig: triggerConfigSchema,
  conditionTree: conditionTreeSchema.optional(),
  reactToAutomation: z.boolean().optional(),
  actions: z
    .array(automationActionInputSchema)
    .min(1, 'Eine Regel braucht mindestens eine Aktion.')
    .max(20),
}

/**
 * Der Geltungsbereich muss zu seinen Angaben passen.
 *
 * Hier geprüft und nicht erst an der Datenbankbedingung: ein Verstoss soll
 * als 400 mit Feldbezug zurückkommen, nicht als 500 aus einem CHECK.
 */
function scopeShape(
  value: { scope?: RuleScope; targetEntityId?: string | null },
  ctx: z.RefinementCtx,
): void {
  if (value.scope === 'OBJECT' && !value.targetEntityId) {
    ctx.addIssue({
      code: 'custom',
      path: ['targetEntityId'],
      message: 'Eine Verkettung braucht ein Objekt.',
    })
  }
  if (value.scope !== 'OBJECT' && value.targetEntityId) {
    ctx.addIssue({
      code: 'custom',
      path: ['targetEntityId'],
      message: 'Nur eine Verkettung hängt an einem einzelnen Objekt.',
    })
  }
}

export const createAutomationRuleSchema = z.object(ruleWritable).superRefine(scopeShape)
export type CreateAutomationRuleRequest = z.infer<typeof createAutomationRuleSchema>

export const updateAutomationRuleSchema = z.object({
  name: ruleWritable.name.optional(),
  enabled: z.boolean().optional(),
  triggerConfig: triggerConfigSchema.optional(),
  conditionTree: conditionTreeSchema.optional(),
  reactToAutomation: z.boolean().optional(),
  /** Ersetzt die Aktionsliste. Aktionen mit `id` bleiben dieselben Zeilen. */
  actions: ruleWritable.actions.optional(),
})
export type UpdateAutomationRuleRequest = z.infer<typeof updateAutomationRuleSchema>

/**
 * Die Regel als ein Satz: „Wenn …, dann …".
 *
 * In `/shared`, damit der Regel-Builder beim Tippen denselben Satz zeigt, den
 * die Liste später vom Server bekommt.
 */
export function describeRule(rule: {
  triggerConfig: TriggerConfig
  conditionTree: ConditionNode | null
  actions: ReadonlyArray<{ config: ActionConfig }>
}): string {
  const bedingung = rule.conditionTree === null ? '' : ' und die Bedingung zutrifft'
  const aktionen = rule.actions.map((action) => describeAction(action.config)).join(', dann ')
  return `Wenn: ${describeTrigger(rule.triggerConfig)}${bedingung} — dann: ${aktionen}`
}

export const automationRuleFilterSchema = z.object({
  scope: z.enum(RULE_SCOPES).optional(),
  targetEntityId: z.string().optional(),
  entityType: entityTypeSchema.optional(),
})
export type AutomationRuleFilter = z.infer<typeof automationRuleFilterSchema>

// ── Vorschau ─────────────────────────────────────────────────────────────────

/**
 * „Diese Regel trifft aktuell auf 7 Aufgaben zu."
 *
 * Nur die Gegenwart. Eine historische Auswertung („hätte 4× ausgelöst") ist
 * bewusst gestrichen: der Verlauf speichert nur geänderte Felder, nicht den
 * ganzen Zustand, sie liesse sich also nicht ehrlich berechnen.
 */
export const rulePreviewRequestSchema = z
  .object({
    entityType: entityTypeSchema,
    /** Nur für den Hinweis, was die Zahl bei einem Zeitauslöser bedeutet. */
    triggerType: z.enum(AUTOMATION_TRIGGERS).optional(),
    scope: z.enum(RULE_SCOPES),
    targetEntityId: z.string().nullable().optional(),
    conditionTree: conditionTreeSchema,
  })
  .superRefine(scopeShape)
export type RulePreviewRequest = z.infer<typeof rulePreviewRequestSchema>

export const rulePreviewSchema = z.object({
  matchCount: z.number(),
  scannedCount: z.number(),
  /** Mehr Objekte im Geltungsbereich als geprüft wurden. */
  truncated: z.boolean(),
  /**
   * Was die Zahl bedeutet, wo sie missverständlich wäre — bei einem
   * zeitbasierten Auslöser zeigt sie, wer im Geltungsbereich liegt, nicht wer
   * demnächst fällig wird. `null`, wo es nichts zu erklären gibt.
   */
  scopeNote: z.string().nullable(),
  samples: z.array(z.object({ id: z.string(), title: z.string() })),
  problems: z.array(
    z.object({ code: z.string(), message: z.string(), field: z.string().optional() }),
  ),
})
export type RulePreviewDto = z.infer<typeof rulePreviewSchema>

/** Der Hinweis zur Vorschau-Zahl, abhängig vom Auslöser. */
export function previewScopeNote(trigger: AutomationTrigger | undefined): string | null {
  if (!trigger || !isTimeTrigger(trigger)) return null
  return 'Die Zahl zeigt, welche Objekte die Bedingung heute erfüllen — nicht, wann der zeitgesteuerte Auslöser für sie fällig wird.'
}

// ── Protokoll ────────────────────────────────────────────────────────────────

export const RUN_STATUSES = ['RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED', 'BLOCKED'] as const
export type RunStatus = (typeof RUN_STATUSES)[number]

export const RUN_CHANGE_OPS = ['CREATE', 'UPDATE', 'COMMENT', 'NOTIFY', 'OFFER'] as const
export type RunChangeOp = (typeof RUN_CHANGE_OPS)[number]

export const UNDO_STATES = ['UNDOABLE', 'UNDONE', 'NOT_UNDOABLE'] as const
export type UndoState = (typeof UNDO_STATES)[number]

export const automationRunChangeSchema = z.object({
  id: z.string(),
  position: z.number(),
  actionPosition: z.number(),
  op: z.enum(RUN_CHANGE_OPS),
  entityType: z.string(),
  entityId: z.string(),
  entityTitle: z.string().nullable(),
  field: z.string().nullable(),
  before: z.unknown(),
  after: z.unknown(),
  undoState: z.enum(UNDO_STATES),
  undoneAt: z.string().nullable(),
})
export type AutomationRunChangeDto = z.infer<typeof automationRunChangeSchema>

export const automationRunSchema = z.object({
  id: z.string(),
  ruleId: z.string().nullable(),
  /** Kopiert: das Protokoll bleibt lesbar, auch wenn die Regel gelöscht ist. */
  ruleName: z.string(),
  cascadeId: z.string(),
  depth: z.number(),
  parentRunId: z.string().nullable(),
  triggerType: z.enum(AUTOMATION_TRIGGERS),
  entityType: entityTypeSchema,
  entityId: z.string(),
  entityTitle: z.string().nullable(),
  status: z.enum(RUN_STATUSES),
  stopReason: z.enum(RUN_STOP_REASONS).nullable(),
  /** Der Abbruchgrund als Satz. */
  stopExplanation: z.string().nullable(),
  errorMessage: z.string().nullable(),
  /** Der Hinweistext bei `NOTIFY` — abrufbar über denselben Weg wie alles andere. */
  notifyMessages: z.array(z.string()),
  changes: z.array(automationRunChangeSchema),
  undoable: z.boolean(),
  undoneAt: z.string().nullable(),
  /**
   * Wie viele Läufe dieser Lauf ausgelöst hat. Rückgängig gemacht wird nur
   * dieser — die Oberfläche sagt das, bevor jemand glaubt, die ganze Kette
   * sei zurückgenommen.
   */
  childRunCount: z.number(),
  /** Wer die auslösende Änderung gemacht hat; `null` bei Zeitauslösern. */
  actorDisplayName: z.string().nullable(),
  /** Nur bei Zeitauslösern: der Zeitpunkt, für den dieser Lauf galt. */
  fireSlot: z.string().nullable(),
  /** Nur am Sammeleintrag „zu spät": wie viele Auslösungen verfallen sind. */
  missedCount: z.number().nullable(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
})
export type AutomationRunDto = z.infer<typeof automationRunSchema>

export const automationRunFilterSchema = z.object({
  ruleId: z.string().optional(),
  cascadeId: z.string().optional(),
  entityId: z.string().optional(),
  status: z.enum(RUN_STATUSES).optional(),
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional(),
})
export type AutomationRunFilter = z.infer<typeof automationRunFilterSchema>

export const automationRunPageSchema = z.object({
  items: z.array(automationRunSchema),
  nextCursor: z.string().nullable(),
})
export type AutomationRunPageDto = z.infer<typeof automationRunPageSchema>

export const undoRunRequestSchema = z.object({
  /** Leer = alles, was sich zurücknehmen lässt. */
  changeIds: z.array(z.string()).max(200).optional(),
  /** Beantwortet die Rückfrage „wurde inzwischen geändert — trotzdem zurücksetzen?". */
  force: z.boolean().optional(),
})
export type UndoRunRequest = z.infer<typeof undoRunRequestSchema>

export const undoResultSchema = z.object({
  status: z.enum(['UNDONE', 'CONFLICT', 'NOTHING_TO_UNDO']),
  revertedFieldCount: z.number(),
  deletedEntityCount: z.number(),
  notUndoable: z.array(z.object({ changeId: z.string(), message: z.string() })),
  conflicts: z.array(
    z.object({
      changeId: z.string(),
      entityType: z.string(),
      entityId: z.string(),
      entityTitle: z.string().nullable(),
      field: z.string(),
      expected: z.unknown(),
      current: z.unknown(),
    }),
  ),
})
export type UndoResultDto = z.infer<typeof undoResultSchema>

// ── Zu bestätigen ────────────────────────────────────────────────────────────

/**
 * `OPEN` ist der **Ruhezustand**, nicht der Fehlerfall.
 *
 * Ein Auftrag entsteht, und dann wird versucht, ihn jemandem sofort
 * vorzulegen. Gelingt das nicht — niemand am Bildschirm, Verbindung weg —,
 * steht er eben in der Liste. Ein verlorenes Ereignis kostet einen Klick,
 * nie einen Termin.
 */
export const PENDING_STATUSES = ['OPEN', 'OFFERED', 'COMPLETED', 'DISMISSED', 'EXPIRED'] as const
export type PendingStatus = (typeof PENDING_STATUSES)[number]

/**
 * Die Vorbefüllung eines Termins.
 *
 * Feldnamen aus dem Vertrag, plus genau ein Zusatzfeld `day`. Es ist nötig,
 * weil `startDate` im Vertrag das Kalenderdatum eines **ganztägigen** Termins
 * ist. „Dieser Tag, Uhrzeit offen" ist weder `startDate` noch `startsAt`, und
 * es still auf eines von beiden abzubilden machte aus jedem Vorschlag einen
 * Ganztagestermin.
 */
export const eventPrefillSchema = z
  .object(eventWritableFields)
  .omit({ reminderOffsets: true })
  .partial()
  .extend({
    day: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    /**
     * Die Länge aus der Termin-Vorlage, wenn der Vorschlag keine feste Zeit
     * hat. Der Dialog rechnet damit das Ende ab der Beginnzeit, die wer den
     * Termin anlegt wählt — „ein Coiffeur-Termin dauert eine Stunde".
     */
    durationMinutes: z
      .number()
      .int()
      .min(1)
      .max(14 * 24 * 60)
      .optional(),
    /**
     * Der verknüpfte Ort aus der Termin-Vorlage (Entwurf Orte, O3). Nicht in
     * `eventWritableFields` — Regeln setzen ihn nicht selbst; er reist nur mit
     * der Vorlage, damit ein umbenannter Ort nicht als alter Text ankommt.
     */
    placeId: z.string().uuid().optional(),
    /**
     * «Kein Ort» aus der Termin-Vorlage (Paket V1): wie beim Anwenden der
     * Vorlage von Hand geht die Marke beim Anlegen mit.
     */
    notNeeded: placeNotNeededSchema.optional(),
  })
export type EventPrefill = z.infer<typeof eventPrefillSchema>

/** Das flache Formular des Termin-Dialogs. */
export interface EventFormPatch {
  day?: string
  endDay?: string
  startTime?: string
  endTime?: string
  isAllDay?: boolean
  title?: string
  location?: string
  descriptionMd?: string
  status?: string
  blocksCapacity?: boolean
  travelBeforeMinutes?: number
  travelAfterMinutes?: number
  tagIds?: string[]
  /** Kein eigenes Formularfeld — der Dialog schickt es beim Anlegen mit. */
  assigneeUserId?: string | null
  /** Der verknüpfte Ort; der Dialog löst ihn nach Id auf (Name aus der Ortsliste). */
  placeId?: string
  /** «Kein Ort» der Vorlage; kein Formularfeld, der Dialog schickt es beim Anlegen mit. */
  notNeeded?: Array<'PLACE'>
  /** Nur ohne feste Zeiten: der Dialog rechnet das Ende ab seiner Beginnzeit. */
  durationMinutes?: number
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * Vertrag → Dialogformular. **Eine** Stelle, von Dialog und Tests benutzt.
 *
 * Die Uhrzeiten werden in der Anwendungszeitzone gelesen — ein Vorschlag „um
 * 14 Uhr" soll im Dialog 14:00 zeigen, gleich, auf welchem Rechner er
 * geöffnet wird.
 */
export function eventPrefillToForm(
  prefill: EventPrefill,
  zone: string = APP_TIMEZONE,
): EventFormPatch {
  const form: EventFormPatch = {}

  if (prefill.title !== undefined) form.title = prefill.title
  if (prefill.location) form.location = prefill.location
  if (prefill.placeId) form.placeId = prefill.placeId
  if (prefill.notNeeded && prefill.notNeeded.length > 0) form.notNeeded = [...prefill.notNeeded]
  if (prefill.descriptionMd) form.descriptionMd = prefill.descriptionMd
  if (prefill.status !== undefined) form.status = prefill.status
  if (prefill.blocksCapacity !== undefined) form.blocksCapacity = prefill.blocksCapacity
  if (prefill.travelBeforeMinutes !== undefined)
    form.travelBeforeMinutes = prefill.travelBeforeMinutes
  if (prefill.travelAfterMinutes !== undefined) form.travelAfterMinutes = prefill.travelAfterMinutes
  if (prefill.tagIds !== undefined) form.tagIds = [...prefill.tagIds]
  // Zuständigkeit aus Regel oder Vorlage — ohne Formularfeld ginge sie sonst
  // still verloren, anders als beim Anwenden derselben Vorlage von Hand.
  if (prefill.assigneeUserId !== undefined) form.assigneeUserId = prefill.assigneeUserId

  const dayOf = (iso: string): string => {
    const wall = wallClockOf(new Date(iso), zone)
    return `${wall.year}-${pad(wall.month)}-${pad(wall.day)}`
  }

  if (prefill.isAllDay) {
    form.isAllDay = true
    // Der Tag aus „Erster Tag" — oder, wenn die Regel nur einen Beginn
    // gesetzt hat, aus dessen Kalendertag. Sonst stünde im Dialog heute.
    const day = prefill.startDate ?? (prefill.startsAt ? dayOf(prefill.startsAt) : undefined)
    if (day) form.day = day
    if (prefill.endDate) form.endDay = prefill.endDate
    return form
  }

  if (prefill.startsAt) {
    const start = wallClockOf(new Date(prefill.startsAt), zone)
    form.isAllDay = false
    form.day = dayOf(prefill.startsAt)
    form.startTime = `${pad(start.hour)}:${pad(start.minute)}`
    // Ein fester Beginn ohne Ende: die Länge der Vorlage, sonst eine Stunde.
    // Das Ende des leeren Formulars (10:00) läge sonst vor einem Beginn um 14:00.
    const endsAt =
      prefill.endsAt ??
      new Date(
        new Date(prefill.startsAt).getTime() + (prefill.durationMinutes ?? 60) * 60_000,
      ).toISOString()
    const ende = wallClockOf(new Date(endsAt), zone)
    form.endTime = dayOf(endsAt) === form.day ? `${pad(ende.hour)}:${pad(ende.minute)}` : '23:59'
    return form
  }

  // „Dieser Tag, Uhrzeit offen" — ob die Regel ihn als `day` oder als
  // „Erster Tag" gesetzt hat. `startDate` fiel hier früher still durch.
  const day = prefill.day ?? prefill.startDate
  if (day) form.day = day
  if (prefill.durationMinutes !== undefined) form.durationMinutes = prefill.durationMinutes
  return form
}

export const pendingConfirmationSchema = z.object({
  id: z.string(),
  runId: z.string(),
  ruleId: z.string().nullable(),
  ruleName: z.string(),
  kind: z.literal('CREATE_EVENT'),
  status: z.enum(PENDING_STATUSES),
  prefill: eventPrefillSchema,
  sourceEntityType: entityTypeSchema,
  sourceEntityId: z.string(),
  sourceEntityTitle: z.string().nullable(),
  completedEntityId: z.string().nullable(),
  createdAt: z.string(),
  expiresAt: z.string(),
})
export type PendingConfirmationDto = z.infer<typeof pendingConfirmationSchema>

export const pendingCountSchema = z.object({ open: z.number() })
export type PendingCountDto = z.infer<typeof pendingCountSchema>
