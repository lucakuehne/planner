import { z } from 'zod'
import { localDateOf } from '../time/timezone.js'
import { eventWritableFields } from '../contracts/events.js'
import { taskWritableFields } from '../contracts/tasks.js'
import { eventWritableFieldKeys, taskWritableFieldKeys } from '../contracts/writable.js'
import {
  evaluateDateExpression,
  dateExpressionSchema,
  type ExpressionContext,
} from './expressions.js'
import { fieldLabel, type AutomationEntityType } from './fields.js'
import { conditionValueSchema } from './schemas.js'
import { isTimeTrigger, type AutomationTrigger } from './triggers.js'

/**
 * Die Aktionen — was eine Regel tut, wenn sie zutrifft.
 *
 * **Die entscheidende Zweiteilung dieser Stufe:**
 *
 * - *serverseitig* — Aufgabe anlegen, Felder ändern, Kommentar, Hinweis. Das
 *   läuft durch, auch wenn niemand am Bildschirm sitzt.
 * - *interaktiv* — Termin anlegen. Diese Aktion erzeugt **keinen** Termin,
 *   sondern einen vorbefüllten Auftrag, den das Frontend als ganz normalen
 *   Termin-Dialog öffnet. Das ist die Lösung des Coiffeur-Beispiels: wann der
 *   nächste Termin ist, weiss die Regel nicht — das weiss erst, wer den
 *   Coiffeur angerufen hat.
 */

export const AUTOMATION_ACTIONS = [
  'CREATE_TASK',
  'UPDATE_FIELDS',
  'ADD_COMMENT',
  'NOTIFY',
  'CREATE_EVENT',
] as const

export type AutomationActionType = (typeof AUTOMATION_ACTIONS)[number]

/**
 * Als Liste und nicht als `if` im Dispatcher: der Regel-Builder braucht
 * dieselbe Unterscheidung, um zu sagen, was ohne Anwesenheit nicht geht.
 */
export const INTERACTIVE_ACTIONS: readonly AutomationActionType[] = ['CREATE_EVENT']

export function isInteractiveAction(action: AutomationActionType): boolean {
  return INTERACTIVE_ACTIONS.includes(action)
}

/** Was „Rückgängig" nicht zurückholt — die Oberfläche benennt es so. */
export const IRREVERSIBLE_ACTIONS: readonly AutomationActionType[] = ['NOTIFY']

export const ACTION_LABELS: Record<AutomationActionType, string> = {
  CREATE_TASK: 'Aufgabe anlegen',
  UPDATE_FIELDS: 'Felder ändern',
  ADD_COMMENT: 'Kommentar schreiben',
  NOTIFY: 'Hinweis anzeigen',
  CREATE_EVENT: 'Termin vorschlagen',
}

// ── Werte ────────────────────────────────────────────────────────────────────

/**
 * Ein Wert in einer Aktion: wörtlich **oder** Ausdruck.
 *
 * Bewusst getrennt und nicht „ein Text, der mit + beginnt, ist ein Ausdruck".
 * Ein Titel „+6w Nachfassen" würde sonst still zu einem Datum.
 */
export const actionValueSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('LITERAL'), value: conditionValueSchema }),
  z.object({ kind: z.literal('EXPRESSION'), expression: dateExpressionSchema }),
])
export type ActionValue = z.infer<typeof actionValueSchema>

export const actionFieldsSchema = z.record(z.string().max(64), actionValueSchema)
export type ActionFields = z.infer<typeof actionFieldsSchema>

/**
 * Wohin eine Aktion schreibt.
 *
 * **Kein Massenziel.** Eine fehlkonfigurierte „alle Aufgaben des Projekts"-
 * Regel veränderte still Hunderte Zeilen, und die Kaskadengrenzen schützen
 * gegen Schleifen, nicht gegen ein grosses Ziel.
 */
export const ACTION_TARGETS = ['TRIGGER', 'PARENT_TASK'] as const
export type ActionTarget = (typeof ACTION_TARGETS)[number]

export const actionConfigSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('CREATE_TASK'),
    templateId: z.string().nullable(),
    fields: actionFieldsSchema,
    /** Legt die neue Aufgabe als Unteraufgabe der auslösenden an. */
    asSubtaskOfTrigger: z.boolean(),
  }),
  z.object({
    type: z.literal('UPDATE_FIELDS'),
    target: z.enum(ACTION_TARGETS),
    fields: actionFieldsSchema,
  }),
  z.object({
    type: z.literal('ADD_COMMENT'),
    target: z.enum(ACTION_TARGETS),
    bodyMd: z.string().trim().min(1).max(5_000),
  }),
  z.object({
    type: z.literal('NOTIFY'),
    message: z.string().trim().min(1).max(500),
  }),
  z.object({
    type: z.literal('CREATE_EVENT'),
    templateId: z.string().nullable(),
    fields: actionFieldsSchema,
  }),
])
export type ActionConfig = z.infer<typeof actionConfigSchema>

// ── Was eine Regel schreiben darf ────────────────────────────────────────────

/**
 * Felder, die eine Regel nicht setzen darf, obwohl ein Formular es kann.
 *
 * - `parentTaskId`: Unteraufgaben entstehen über `asSubtaskOfTrigger`, nicht
 *   über ein umgehängtes Feld.
 * - `afterCompletion`: eine Regel, die Ketten anlegt, erzeugt Abläufe, die im
 *   Protokoll nicht mehr als Kette erkennbar sind.
 * - `reminderOffsets`: werden im Backend nirgends verarbeitet.
 */
const NOT_FOR_RULES = new Set(['parentTaskId', 'afterCompletion', 'reminderOffsets'])

export function automationWritableFields(entityType: AutomationEntityType): readonly string[] {
  const alle = entityType === 'TASK' ? taskWritableFieldKeys : eventWritableFieldKeys
  return alle.filter((field) => !NOT_FOR_RULES.has(field))
}

export function isAutomationWritable(entityType: AutomationEntityType, field: string): boolean {
  return automationWritableFields(entityType).includes(field)
}

/** Die Feldschemata der Formulare — die Messlatte für wörtliche Werte. */
const FIELD_SCHEMAS: Record<AutomationEntityType, Record<string, z.ZodType>> = {
  TASK: taskWritableFields,
  EVENT: eventWritableFields,
}

/** Felder, die einen Datumsausdruck aufnehmen können. */
const DATE_FIELDS: Record<AutomationEntityType, readonly string[]> = {
  TASK: ['earliestStartAt', 'latestStartAt', 'latestEndAt'],
  EVENT: ['startsAt', 'endsAt', 'startDate', 'endDate'],
}

/** Die Felder, die einen Datumsausdruck wie `today + 6w` aufnehmen — für den Regel-Builder. */
export function expressionFieldsFor(entityType: AutomationEntityType): readonly string[] {
  return DATE_FIELDS[entityType]
}

/** Kalenderdaten ohne Uhrzeit — ein Ausdruck liefert dort den lokalen Tag. */
const PLAIN_DATE_FIELDS = new Set(['startDate', 'endDate'])

// ── Ziel ─────────────────────────────────────────────────────────────────────

/**
 * Was eine Aktion tatsächlich anfasst — für den Berührungszähler.
 *
 * - `EXISTING`: ein bestehendes Objekt wird verändert.
 * - `NEW`: es entsteht etwas; ein bestehendes Objekt wird nicht berührt.
 * - `NONE`: es wird nichts verändert (ein Hinweis).
 * - `MISSING`: das Ziel gibt es nicht — etwa „Elternaufgabe" ohne Elternteil.
 */
export type ActionTargetRef =
  | { kind: 'EXISTING'; entityType: AutomationEntityType; entityId: string }
  | { kind: 'NEW'; entityType: AutomationEntityType }
  | { kind: 'NONE' }
  | { kind: 'MISSING' }

export function resolveActionTarget(
  config: ActionConfig,
  trigger: { entityType: AutomationEntityType; entityId: string; parentTaskId: string | null },
): ActionTargetRef {
  switch (config.type) {
    case 'CREATE_TASK':
      return { kind: 'NEW', entityType: 'TASK' }
    case 'CREATE_EVENT':
      return { kind: 'NEW', entityType: 'EVENT' }
    case 'NOTIFY':
      return { kind: 'NONE' }
    case 'UPDATE_FIELDS':
    case 'ADD_COMMENT':
      if (config.target === 'TRIGGER') {
        return { kind: 'EXISTING', entityType: trigger.entityType, entityId: trigger.entityId }
      }
      return trigger.entityType === 'TASK' && trigger.parentTaskId
        ? { kind: 'EXISTING', entityType: 'TASK', entityId: trigger.parentTaskId }
        : { kind: 'MISSING' }
  }
}

// ── Prüfung ──────────────────────────────────────────────────────────────────

export type ActionProblem =
  | { code: 'UNKNOWN_FIELD'; field: string; message: string }
  | { code: 'NOT_WRITABLE'; field: string; message: string }
  | { code: 'EXPRESSION_ON_NON_DATE'; field: string; message: string }
  | { code: 'BAD_EXPRESSION'; field: string; message: string }
  | { code: 'INVALID_VALUE'; field: string; message: string }
  | { code: 'NO_PARENT_POSSIBLE'; message: string }
  | { code: 'INTERACTIVE_WITH_TIME_TRIGGER'; message: string }

/** Auf welche Objektart schreibt diese Aktion? */
function writesTo(config: ActionConfig, ruleEntity: AutomationEntityType): AutomationEntityType {
  switch (config.type) {
    case 'CREATE_TASK':
      return 'TASK'
    case 'CREATE_EVENT':
      return 'EVENT'
    case 'UPDATE_FIELDS':
    case 'ADD_COMMENT':
      return config.target === 'PARENT_TASK' ? 'TASK' : ruleEntity
    case 'NOTIFY':
      return ruleEntity
  }
}

/**
 * Prüft eine Aktion **beim Speichern** der Regel.
 *
 * Alles, was hier auffliegt, flöge sonst erst beim Auslösen auf — nachts,
 * unbeaufsichtigt, als Fehlereintrag, den niemand liest.
 */
export function validateActionConfig(
  config: ActionConfig,
  entityType: AutomationEntityType,
  trigger: AutomationTrigger,
): ActionProblem[] {
  const problems: ActionProblem[] = []

  // Ein Termin-Vorschlag braucht jemanden, dem er vorgelegt wird. Unter einem
  // zeitbasierten Auslöser gibt es niemanden, der gerade etwas getan hat.
  if (isInteractiveAction(config.type) && isTimeTrigger(trigger)) {
    problems.push({
      code: 'INTERACTIVE_WITH_TIME_TRIGGER',
      message:
        'Einen Termin vorschlagen geht nur, wenn jemand etwas getan hat — nicht bei einem zeitgesteuerten Auslöser.',
    })
  }

  if (
    (config.type === 'UPDATE_FIELDS' || config.type === 'ADD_COMMENT') &&
    config.target === 'PARENT_TASK' &&
    entityType !== 'TASK'
  ) {
    problems.push({
      code: 'NO_PARENT_POSSIBLE',
      message: 'Nur Aufgaben haben eine übergeordnete Aufgabe.',
    })
  }

  if (config.type === 'CREATE_TASK' && config.asSubtaskOfTrigger && entityType !== 'TASK') {
    problems.push({
      code: 'NO_PARENT_POSSIBLE',
      message: 'Unteraufgaben gibt es nur unter Aufgaben, nicht unter Terminen.',
    })
  }

  if (
    config.type === 'CREATE_TASK' ||
    config.type === 'UPDATE_FIELDS' ||
    config.type === 'CREATE_EVENT'
  ) {
    const ziel = writesTo(config, entityType)
    const alle = ziel === 'TASK' ? taskWritableFieldKeys : eventWritableFieldKeys

    for (const [field, value] of Object.entries(config.fields)) {
      if (!alle.includes(field)) {
        problems.push({
          code: 'UNKNOWN_FIELD',
          field,
          message: `Das Feld „${field}" gibt es an diesem Objekt nicht.`,
        })
        continue
      }
      if (!isAutomationWritable(ziel, field)) {
        problems.push({
          code: 'NOT_WRITABLE',
          field,
          message: `Das Feld „${field}" kann eine Regel nicht setzen.`,
        })
        continue
      }
      if (value.kind === 'EXPRESSION' && !DATE_FIELDS[ziel].includes(field)) {
        problems.push({
          code: 'EXPRESSION_ON_NON_DATE',
          field,
          message: `Ein Datumsausdruck passt nicht in „${field}".`,
        })
        continue
      }
      // Ein wörtlicher Wert muss dem Vertrag des Formulars genügen — dieselbe
      // Prüfung, die der Schreibpfad beim Auslösen ohnehin machte, nur jetzt
      // und nicht nachts als Fehlschlag.
      if (value.kind === 'LITERAL' && !FIELD_SCHEMAS[ziel][field]!.safeParse(value.value).success) {
        problems.push({
          code: 'INVALID_VALUE',
          field,
          message: `Der Wert für „${field}" ist nicht gültig.`,
        })
      }
    }
  }

  return problems
}

/** Die Aktion als deutscher Satz. */
export function describeAction(config: ActionConfig): string {
  switch (config.type) {
    case 'CREATE_TASK':
      return config.asSubtaskOfTrigger ? 'Unteraufgabe anlegen' : 'Aufgabe anlegen'
    case 'CREATE_EVENT':
      return 'Termin vorschlagen'
    case 'UPDATE_FIELDS': {
      const felder = Object.keys(config.fields)
      const wo = config.target === 'PARENT_TASK' ? ' an der übergeordneten Aufgabe' : ''
      return felder.length === 0
        ? `Nichts ändern${wo}`
        : `${felder.map((feld) => fieldLabel(feld, 'TASK')).join(', ')} ändern${wo}`
    }
    case 'ADD_COMMENT':
      return config.target === 'PARENT_TASK'
        ? 'Kommentar an der übergeordneten Aufgabe'
        : 'Kommentar schreiben'
    case 'NOTIFY':
      return `Hinweis: „${config.message}"`
  }
}

// ── Auflösen ─────────────────────────────────────────────────────────────────

export interface ResolvedFields {
  fields: Record<string, unknown>
  problems: ActionProblem[]
}

/**
 * Macht aus Vorlage und Aktionsfeldern die tatsächlichen Werte.
 *
 * Reihenfolge: **Vorlage zuerst, Aktion darüber.** Die Vorlage ist die
 * allgemeine Absicht („ein Coiffeur-Termin dauert eine Stunde"), die Aktion
 * die besondere („in sechs Wochen").
 *
 * Ein Ausdruck, der sich nicht auswerten lässt, lässt das Feld **nicht** still
 * weg — er ist ein Problem, und die Aktion scheitert daran. Eine Aufgabe ohne
 * die Deadline, die die Regel ihr geben wollte, wäre schlimmer als keine.
 */
export function resolveActionFields(
  fields: ActionFields,
  ctx: ExpressionContext & { template: Record<string, unknown> | null },
): ResolvedFields {
  const result: Record<string, unknown> = { ...(ctx.template ?? {}) }
  const problems: ActionProblem[] = []

  for (const [field, value] of Object.entries(fields)) {
    if (value.kind === 'LITERAL') {
      result[field] = value.value
      continue
    }
    const evaluated = evaluateDateExpression(value.expression, ctx)
    if (!evaluated.ok) {
      problems.push({ code: 'BAD_EXPRESSION', field, message: evaluated.reason })
      continue
    }
    result[field] = PLAIN_DATE_FIELDS.has(field)
      ? localDateOf(evaluated.value, ctx.zone)
      : evaluated.value.toISOString()
  }

  return { fields: result, problems }
}
