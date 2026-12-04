import type { AutomationEntityType } from './fields.js'
import type { AutomationTrigger, ChangeOp, TriggerChange, TriggerSignal } from './triggers.js'

/**
 * Was ein Schreibvorgang meldet — aus dem, was er geändert hat.
 *
 * Rein und an einer Stelle, damit jeder Schreibpfad dieselben Signale
 * erzeugt: ein Statuswechsel über das Auswahlfeld meldet dasselbe wie das
 * Abhaken, und eine Regel „Aufgabe wird erledigt" greift bei beidem.
 *
 * **Nur Signale, die zutreffen können.** Der Dispatcher wählt Regeln nach
 * Auslöserart aus; ein Signal für jede Art bei jedem Tastendruck hiesse, bei
 * jedem Tastendruck alle Regeln zu laden, nur damit `triggerMatches` sie
 * wieder verwirft.
 *
 * Zeitbasierte Auslöser kommen hier nicht vor: die findet ein minütlicher Job
 * über eine Abfrage, nicht über einen Schreibvorgang.
 */
export interface SignalInput {
  entityType: AutomationEntityType
  entityId: string
  op: ChangeOp
  /** In den Feldnamen des Bedingungskatalogs — `status` bei Terminen, nicht `eventStatus`. */
  changes: readonly TriggerChange[]
  triggerDate: string | null
}

export function buildSignals(input: SignalInput): TriggerSignal[] {
  const has = (field: string): boolean => input.changes.some((entry) => entry.field === field)
  const triggers: AutomationTrigger[] = []

  if (input.op === 'CREATED') {
    triggers.push('ENTITY_CREATED')
  } else {
    if (input.entityType === 'TASK') {
      if (input.op === 'COMPLETED') triggers.push('TASK_COMPLETED')
      if (has('statusId') || has('statusCategory')) triggers.push('STATUS_CHANGED')
    } else if (has('status')) {
      triggers.push('EVENT_STATUS_CHANGED')
    }
    if (input.changes.length > 0) triggers.push('FIELD_CHANGED')
  }

  return triggers.map((trigger) => ({
    trigger,
    entityType: input.entityType,
    entityId: input.entityId,
    op: input.op,
    changes: input.changes.map((entry) => ({ ...entry })),
    triggerDate: input.triggerDate,
  }))
}

/**
 * Die Unterschiede zweier Zustände, in vergleichbarer Form.
 *
 * Zeitpunkte werden zu ISO-Text, Listen werden sortiert verglichen — eine
 * Tag-Liste in anderer Reihenfolge ist keine Änderung, und ein `Date` ist nie
 * gleich einem anderen `Date`, auch wenn beide denselben Zeitpunkt meinen.
 */
export function diffFields(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  fields: readonly string[],
): TriggerChange[] {
  const changes: TriggerChange[] = []
  for (const field of fields) {
    if (!(field in after)) continue
    const from = normalize(before[field])
    const to = normalize(after[field])
    if (!sameValue(from, to)) changes.push({ field, from, to })
  }
  return changes
}

function normalize(value: unknown): unknown {
  if (value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return [...value]
  return value
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    const left = [...a].map(String).sort()
    const right = [...b].map(String).sort()
    return left.every((entry, index) => entry === right[index])
  }
  return Object.is(a, b)
}
