import { z } from 'zod'
import { EVENT_STATUSES, STATUS_CATEGORIES } from '../constants.js'
import type { CascadeDenial } from './cascade.js'
import {
  fieldLabel,
  findConditionField,
  SIGNAL_FIELDS,
  type AutomationEntityType,
} from './fields.js'

/**
 * Die Auslöser — wann eine Regel überhaupt geprüft wird.
 *
 * Acht, und kein manueller Knopf. Drei davon weckt nicht der Schreibpfad,
 * sondern ein minütlicher Job: „Datum erreicht", „N Tage vor der Deadline",
 * „Termin vorbei". Für sie gibt es keine Änderung, auf die man reagieren
 * könnte — nur die Zeit, die vergeht.
 *
 * `EVENT_ENDED` und `EVENT_STATUS_CHANGED` sind bewusst **zwei** Auslöser.
 * „Durchgeführt" wird von Hand gesetzt; also feuert der eine zeitgesteuert,
 * auch wenn nie jemand nachträgt, und der andere erst beim bewussten
 * Nachtragen. Für „nach dem Coiffeur den nächsten planen" will man den
 * zweiten — sonst löst die Regel auch bei einem verpassten Termin aus.
 */

export const AUTOMATION_TRIGGERS = [
  'STATUS_CHANGED',
  'TASK_COMPLETED',
  'EVENT_STATUS_CHANGED',
  'ENTITY_CREATED',
  'FIELD_CHANGED',
  'DATE_REACHED',
  'BEFORE_DEADLINE',
  'EVENT_ENDED',
] as const

export type AutomationTrigger = (typeof AUTOMATION_TRIGGERS)[number]

/** Diese drei weckt kein Schreibpfad, sondern der minütliche Job. */
export const TIME_TRIGGERS: readonly AutomationTrigger[] = [
  'DATE_REACHED',
  'BEFORE_DEADLINE',
  'EVENT_ENDED',
]

export const WRITE_PATH_TRIGGERS: readonly AutomationTrigger[] = AUTOMATION_TRIGGERS.filter(
  (trigger) => !TIME_TRIGGERS.includes(trigger),
)

export function isTimeTrigger(trigger: AutomationTrigger): boolean {
  return TIME_TRIGGERS.includes(trigger)
}

const ENTITY_OF: Record<AutomationTrigger, AutomationEntityType | null> = {
  STATUS_CHANGED: 'TASK',
  TASK_COMPLETED: 'TASK',
  EVENT_STATUS_CHANGED: 'EVENT',
  ENTITY_CREATED: null,
  FIELD_CHANGED: null,
  DATE_REACHED: null,
  BEFORE_DEADLINE: 'TASK',
  EVENT_ENDED: 'EVENT',
}

/** `null` = an beiden Objektarten möglich. */
export function entityTypeOfTrigger(trigger: AutomationTrigger): AutomationEntityType | null {
  return ENTITY_OF[trigger]
}

export function triggersFor(entityType: AutomationEntityType): readonly AutomationTrigger[] {
  return AUTOMATION_TRIGGERS.filter((trigger) => {
    const passend = ENTITY_OF[trigger]
    return passend === null || passend === entityType
  })
}

export const TRIGGER_LABELS: Record<AutomationTrigger, string> = {
  STATUS_CHANGED: 'Status ändert sich',
  TASK_COMPLETED: 'Aufgabe wird erledigt',
  EVENT_STATUS_CHANGED: 'Terminstatus ändert sich',
  ENTITY_CREATED: 'Wird angelegt',
  FIELD_CHANGED: 'Feld ändert sich',
  DATE_REACHED: 'Datum erreicht',
  BEFORE_DEADLINE: 'Vor der Deadline',
  EVENT_ENDED: 'Termin ist vorbei',
}

// ── Konfiguration ────────────────────────────────────────────────────────────
//
// Die Unterscheidung heisst `type` und nicht `kind`: ein CHECK in der
// Datenbank erzwingt `trigger_config->>'type' = trigger_type`, damit Spalte
// und JSONB nicht auseinanderlaufen können.

/** Eine Uhrzeit auf der Wanduhr, `HH:MM`. */
export const wallTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Erwartet wird eine Uhrzeit wie 08:00.')

/**
 * Eine Liste von Zuständen, `null` heisst „beliebig".
 *
 * Eine **leere** Liste gibt es nicht: sie hiesse „aus keinem Zustand" und
 * damit „nie" — eine Regel, die sich anlegen lässt und nie auslöst.
 */
function zustaende<T extends z.ZodTypeAny>(item: T) {
  return z.array(item).min(1).max(20).nullable()
}

export const triggerConfigSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('STATUS_CHANGED'),
    /** Nach konkretem Status oder nach Kategorie („wird erledigt" in jedem Status-Set). */
    match: z.enum(['STATUS', 'CATEGORY']),
    from: zustaende(z.string().max(64)),
    to: zustaende(z.string().max(64)),
  }),
  // Ohne Parameter, wie im Plan. Wer nach der Ist-Dauer unterscheiden will,
  // schreibt das in die Bedingung — dafür gibt es sie.
  z.object({ type: z.literal('TASK_COMPLETED') }),
  z.object({
    type: z.literal('EVENT_STATUS_CHANGED'),
    from: zustaende(z.enum(EVENT_STATUSES)),
    to: zustaende(z.enum(EVENT_STATUSES)),
  }),
  // Kein eigenes Projektfeld: das Projekt steht im Geltungsbereich der Regel.
  // Zwei Stellen für dieselbe Aussage liefen sonst auseinander.
  z.object({ type: z.literal('ENTITY_CREATED') }),
  z.object({
    type: z.literal('FIELD_CHANGED'),
    fields: z.array(z.string().min(1).max(64)).min(1).max(20),
  }),
  z.object({
    type: z.literal('DATE_REACHED'),
    anchorField: z.string().min(1).max(64),
    /** Positiv = danach, negativ = davor, in Kalendertagen. */
    offsetDays: z.number().int().min(-365).max(365),
    atLocalTime: wallTimeSchema,
  }),
  z.object({
    type: z.literal('BEFORE_DEADLINE'),
    days: z.number().int().min(0).max(365),
    atLocalTime: wallTimeSchema,
  }),
  z.object({
    type: z.literal('EVENT_ENDED'),
    /** Wie lange nach dem Ende gewartet wird — damit ein überzogener Termin nicht zu früh zählt. */
    graceMinutes: z.number().int().min(0).max(1440),
  }),
])

export type TriggerConfig = z.infer<typeof triggerConfigSchema>

// ── Das Signal ───────────────────────────────────────────────────────────────

/** Gleiche Form wie der Verlaufseintrag — der Schreibpfad rechnet den Unterschied ohnehin. */
export interface TriggerChange {
  field: string
  from: unknown
  to: unknown
}

export const CHANGE_OPS = ['CREATED', 'UPDATED', 'COMPLETED', 'REOPENED'] as const
export type ChangeOp = (typeof CHANGE_OPS)[number]

/**
 * Woher eine Änderung stammt.
 *
 * `RULE` ist der Grund für die Unterdrückung: Änderungen, die selbst von einer
 * Regel kommen, lösen andere Regeln standardmässig **nicht** aus. `SYSTEM`
 * steht für eingebaute Abläufe wie „X nach Erledigung" — sie zählen nicht in
 * die Kaskade und werden auch nicht unterdrückt.
 */
export const CHANGE_ORIGINS = ['USER', 'RULE', 'SYSTEM'] as const
export type ChangeOrigin = (typeof CHANGE_ORIGINS)[number]

/**
 * Was der Schreibpfad meldet. Ein Schreibvorgang, mehrere Signale: so läuft
 * jede Regel höchstens einmal je Benutzeraktion.
 */
export interface TriggerSignal {
  trigger: AutomationTrigger
  entityType: AutomationEntityType
  entityId: string
  op: ChangeOp
  changes: readonly TriggerChange[]
  /** Anker für `trigger_date` in Ausdrücken. ISO-8601 oder `null`. */
  triggerDate: string | null
}

export type TriggerVerdict = { fires: true } | { fires: false; reason: string }

function change(signal: TriggerSignal, field: string): TriggerChange | undefined {
  return signal.changes.find((entry) => entry.field === field)
}

function passt(liste: readonly string[] | null, wert: unknown): boolean {
  return liste === null || (wert !== null && wert !== undefined && liste.includes(String(wert)))
}

/**
 * Trifft dieser Auslöser auf dieses Signal zu?
 *
 * Rein und ohne Datenbank — dieselbe Funktion bedient Dispatcher und
 * Vorschau. Zeitbasierte Auslöser antworten immer mit „nein": die findet der
 * minütliche Job über eine Abfrage, nicht über ein Signal.
 */
export function triggerMatches(config: TriggerConfig, signal: TriggerSignal): TriggerVerdict {
  if (isTimeTrigger(config.type)) return { fires: false, reason: 'TIME_BASED' }
  if (signal.trigger !== config.type) return { fires: false, reason: 'OTHER_TRIGGER' }

  switch (config.type) {
    case 'STATUS_CHANGED': {
      // Das Signal trägt beide Felder: den Status und seine Kategorie. Ohne
      // die Kategorie müsste hier eine Statustabelle nachgeschlagen werden,
      // und die Funktion wäre im Regel-Builder nicht mehr benutzbar.
      const feld = config.match === 'STATUS' ? 'statusId' : 'statusCategory'
      const wechsel = change(signal, feld)
      if (!wechsel) return { fires: false, reason: 'NO_CHANGE' }
      if (!passt(config.from, wechsel.from)) return { fires: false, reason: 'FROM' }
      if (!passt(config.to, wechsel.to)) return { fires: false, reason: 'TO' }
      return { fires: true }
    }
    case 'TASK_COMPLETED':
      return signal.op === 'COMPLETED' ? { fires: true } : { fires: false, reason: 'NOT_COMPLETED' }
    case 'EVENT_STATUS_CHANGED': {
      const wechsel = change(signal, 'status')
      if (!wechsel) return { fires: false, reason: 'NO_CHANGE' }
      if (!passt(config.from, wechsel.from)) return { fires: false, reason: 'FROM' }
      if (!passt(config.to, wechsel.to)) return { fires: false, reason: 'TO' }
      return { fires: true }
    }
    case 'ENTITY_CREATED':
      return signal.op === 'CREATED' ? { fires: true } : { fires: false, reason: 'NOT_CREATED' }
    case 'FIELD_CHANGED':
      return signal.changes.some((entry) => config.fields.includes(entry.field))
        ? { fires: true }
        : { fires: false, reason: 'OTHER_FIELDS' }
  }
  return { fires: false, reason: 'UNKNOWN' }
}

/** Der Auslöser als deutscher Satz. */
export function describeTrigger(config: TriggerConfig): string {
  const liste = (werte: readonly string[] | null): string =>
    werte === null ? 'beliebig' : werte.join(' oder ')

  switch (config.type) {
    case 'STATUS_CHANGED':
      return `${config.match === 'CATEGORY' ? 'Status-Kategorie' : 'Status'} wechselt von ${liste(config.from)} zu ${liste(config.to)}`
    case 'TASK_COMPLETED':
      return 'Aufgabe wird erledigt'
    case 'EVENT_STATUS_CHANGED':
      return `Terminstatus wechselt von ${liste(config.from)} zu ${liste(config.to)}`
    case 'ENTITY_CREATED':
      return 'Wird angelegt'
    case 'FIELD_CHANGED':
      return `Eines dieser Felder ändert sich: ${config.fields.map((field) => fieldLabel(field)).join(', ')}`
    case 'DATE_REACHED': {
      const richtung =
        config.offsetDays === 0
          ? 'am Tag'
          : config.offsetDays > 0
            ? `${config.offsetDays} Tage nach`
            : `${-config.offsetDays} Tage vor`
      // Die Beschriftung, nicht der interne Name — „Frühestens beginnen",
      // nicht „earliestStartAt". Die Datumsfelder beider Objektarten sind
      // verschieden benannt, also genügt die erste Fundstelle.
      const feld =
        (
          findConditionField('TASK', config.anchorField) ??
          findConditionField('EVENT', config.anchorField)
        )?.label ?? config.anchorField
      return `${richtung} „${feld}", um ${config.atLocalTime}`
    }
    case 'BEFORE_DEADLINE':
      return config.days === 0
        ? `Am Tag der Deadline, um ${config.atLocalTime}`
        : `${config.days} Tage vor der Deadline, um ${config.atLocalTime}`
    case 'EVENT_ENDED':
      return config.graceMinutes === 0
        ? 'Sobald der Termin vorbei ist'
        : `${config.graceMinutes} Minuten nach Terminende`
  }
}

// ── Prüfung ──────────────────────────────────────────────────────────────────

export type TriggerProblem =
  | { code: 'UNKNOWN_FIELD'; field: string; message: string }
  | { code: 'FIELD_NOT_DATE'; field: string; message: string }
  | { code: 'TRIGGER_NOT_FOR_ENTITY'; message: string }
  | { code: 'UNKNOWN_CATEGORY'; field: string; message: string }
  | { code: 'FIELD_NOT_OBSERVABLE'; field: string; message: string }

/** Passt der Auslöser zur Objektart, und gibt es die genannten Felder? */
export function validateTriggerConfig(
  config: TriggerConfig,
  entityType: AutomationEntityType,
): TriggerProblem[] {
  const problems: TriggerProblem[] = []

  const passend = ENTITY_OF[config.type]
  if (passend !== null && passend !== entityType) {
    problems.push({
      code: 'TRIGGER_NOT_FOR_ENTITY',
      message: `„${TRIGGER_LABELS[config.type]}" gibt es nur für ${passend === 'TASK' ? 'Aufgaben' : 'Termine'}.`,
    })
  }

  // Nach Kategorie heisst: die Werte sind Kategorien, keine Status-Ids. Ein
  // Tippfehler ergäbe sonst eine Regel, die nie auslöst.
  if (config.type === 'STATUS_CHANGED' && config.match === 'CATEGORY') {
    for (const value of [...(config.from ?? []), ...(config.to ?? [])]) {
      if (!(STATUS_CATEGORIES as readonly string[]).includes(value)) {
        problems.push({
          code: 'UNKNOWN_CATEGORY',
          field: value,
          message: `„${value}" ist keine Status-Kategorie.`,
        })
      }
    }
  }

  if (config.type === 'FIELD_CHANGED') {
    for (const field of config.fields) {
      const known = findConditionField(entityType, field)
      if (!known) {
        problems.push({
          code: 'UNKNOWN_FIELD',
          field,
          message: `Das Feld „${field}" gibt es an diesem Objekt nicht.`,
        })
      } else if (!SIGNAL_FIELDS[entityType].includes(field)) {
        // Berechnet, nicht bearbeitet: kein Schreibvorgang meldet es, die
        // Regel löste nie aus. In der Bedingung wirkt es dagegen.
        problems.push({
          code: 'FIELD_NOT_OBSERVABLE',
          field,
          message: `„${known.label}" wird berechnet und nicht bearbeitet — darauf kann „Feld ändert sich" nicht reagieren. Prüfe es in der Bedingung.`,
        })
      }
    }
  }

  if (config.type === 'DATE_REACHED') {
    const field = findConditionField(entityType, config.anchorField)
    if (!field) {
      problems.push({
        code: 'UNKNOWN_FIELD',
        field: config.anchorField,
        message: `Das Feld „${config.anchorField}" gibt es an diesem Objekt nicht.`,
      })
    } else if (field.type !== 'date') {
      problems.push({
        code: 'FIELD_NOT_DATE',
        field: config.anchorField,
        message: `„${field.label}" ist kein Datum.`,
      })
    }
  }

  return problems
}

// ── Abbruchgründe ────────────────────────────────────────────────────────────

/**
 * Warum ein Lauf nicht oder nicht vollständig stattfand.
 *
 * **Eine** Liste für Datenbank-CHECK, Vertrag und Oberfläche. Die ersten fünf
 * sind die Kaskadengrenzen; der Typtest darunter bricht den Bau, sobald
 * `cascade.ts` einen Grund ergänzt, den diese Liste nicht kennt.
 */
export const RUN_STOP_REASONS = [
  'REENTRY',
  'DEPTH',
  'ACTIONS',
  'OBJECT_TOUCHES',
  'WALLCLOCK',
  'THROTTLE',
  'SUPPRESSED',
  'CONDITIONS',
  'ENTITY_GONE',
  'NO_ACTOR',
  'NO_ACCESS',
  'TOO_LATE',
  'RESTART',
] as const

export type RunStopReason = (typeof RUN_STOP_REASONS)[number]

type CascadeCodesCovered = CascadeDenial['code'] extends RunStopReason ? true : never
/** Wird nie gelesen — existiert nur, damit der Typtest oben gilt. */
export const CASCADE_CODES_COVERED: CascadeCodesCovered = true

export const STOP_REASON_LABELS: Record<RunStopReason, string> = {
  REENTRY: 'Kreis erkannt: diese Regel hat in derselben Kette schon ausgelöst',
  DEPTH: 'Zu viele Regeln hintereinander',
  ACTIONS: 'Zu viele Aktionen in einer Auslösung',
  OBJECT_TOUCHES: 'Dasselbe Objekt zu oft verändert',
  WALLCLOCK: 'Auslösung dauerte zu lange',
  THROTTLE: 'Zu oft in der letzten Stunde',
  SUPPRESSED: 'Die Änderung stammte von einer Regel',
  CONDITIONS: 'Bedingung nicht erfüllt',
  ENTITY_GONE: 'Das Objekt gibt es nicht mehr',
  NO_ACTOR: 'Niemand, in dessen Namen die Regel laufen könnte',
  NO_ACCESS: 'Keine Schreibrechte auf das Projekt',
  TOO_LATE: 'Zu lange verpasst, um nachgeholt zu werden',
  RESTART: 'Durch einen Neustart unterbrochen',
}
