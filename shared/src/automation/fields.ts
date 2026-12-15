import { EVENT_STATUSES, STATUS_CATEGORIES } from '../constants.js'

/**
 * Welche Felder eine Bedingung prüfen darf — und welchen Typ sie haben.
 *
 * Der Katalog steht in `/shared`, weil er zweimal gebraucht wird: der
 * Regel-Builder baut daraus seine Auswahlfelder, und der Schreibpfad prüft
 * damit, dass eine gespeicherte Regel nur auf Felder zeigt, die es gibt.
 * Zwei getrennte Listen wären die sichere Quelle für eine Regel, die sich
 * anlegen lässt und dann nie zutrifft.
 *
 * **Bewusst nicht vollständig.** Aufgenommen ist, wonach man sinnvoll
 * verzweigen kann. Zählwerte wie `commentCount` fehlen, weil eine Regel
 * „mehr als drei Kommentare" niemandem hilft; berechnete Vorschläge wie
 * `suggestedLatestStartAt` fehlen, weil eine Regel auf einen Vorschlag
 * reagieren würde, den nie jemand getroffen hat.
 */

export const CONDITION_FIELD_TYPES = [
  'string',
  'number',
  'boolean',
  'date',
  'enum',
  'id',
  'idList',
] as const

export type ConditionFieldType = (typeof CONDITION_FIELD_TYPES)[number]

export interface ConditionField {
  /** Der Name im DTO — zugleich der Schlüssel im Auswertungskontext. */
  key: string
  type: ConditionFieldType
  /** Was im Regel-Builder danebensteht. */
  label: string
  /** Nur bei `enum`: die erlaubten Werte. */
  options?: readonly string[]
}

const TASK_FIELDS: readonly ConditionField[] = [
  { key: 'title', type: 'string', label: 'Titel' },
  { key: 'descriptionMd', type: 'string', label: 'Beschreibung' },
  { key: 'statusId', type: 'id', label: 'Status' },
  {
    key: 'statusCategory',
    type: 'enum',
    label: 'Status-Kategorie',
    options: STATUS_CATEGORIES,
  },
  { key: 'assigneeUserId', type: 'id', label: 'Zuständig' },
  { key: 'parentTaskId', type: 'id', label: 'Übergeordnete Aufgabe' },
  { key: 'earliestStartAt', type: 'date', label: 'Frühestens beginnen' },
  { key: 'latestStartAt', type: 'date', label: 'Spätestens beginnen' },
  { key: 'latestEndAt', type: 'date', label: 'Spätestens abschliessen' },
  { key: 'estimatedDurationMinutes', type: 'number', label: 'Geschätzte Dauer' },
  { key: 'actualDurationMinutes', type: 'number', label: 'Tatsächliche Dauer' },
  { key: 'plannedMinutes', type: 'number', label: 'Eingeplante Zeit' },
  { key: 'openSubtaskCount', type: 'number', label: 'Offene Unteraufgaben' },
  { key: 'isOverdue', type: 'boolean', label: 'Überfällig' },
  { key: 'tagIds', type: 'idList', label: 'Tags' },
]

const EVENT_FIELDS: readonly ConditionField[] = [
  { key: 'title', type: 'string', label: 'Titel' },
  { key: 'descriptionMd', type: 'string', label: 'Beschreibung' },
  { key: 'location', type: 'string', label: 'Ort' },
  { key: 'status', type: 'enum', label: 'Terminstatus', options: EVENT_STATUSES },
  { key: 'assigneeUserId', type: 'id', label: 'Zuständig' },
  { key: 'isAllDay', type: 'boolean', label: 'Ganztägig' },
  { key: 'blocksCapacity', type: 'boolean', label: 'Blockiert den Tag' },
  { key: 'startsAt', type: 'date', label: 'Beginn' },
  { key: 'endsAt', type: 'date', label: 'Ende' },
  { key: 'travelBeforeMinutes', type: 'number', label: 'Reisezeit davor' },
  { key: 'travelAfterMinutes', type: 'number', label: 'Reisezeit danach' },
  { key: 'seriesId', type: 'id', label: 'Serie' },
  { key: 'tagIds', type: 'idList', label: 'Tags' },
]

export type AutomationEntityType = 'TASK' | 'EVENT'

export const AUTOMATION_ENTITY_TYPES: readonly AutomationEntityType[] = ['TASK', 'EVENT']

/**
 * Die Felder, deren Änderung ein Schreibvorgang meldet — nur auf sie kann
 * „Feld ändert sich" reagieren.
 *
 * Abgeleitete Felder fehlen mit Absicht: „offene Unteraufgaben",
 * „überfällig", „eingeplante Zeit" und „Serie" ändern sich, ohne dass jemand
 * an genau diesem Objekt schreibt. Eine Regel darauf liesse sich speichern und
 * löste nie aus. In einer Bedingung sind sie dagegen richtig aufgehoben.
 */
export const SIGNAL_FIELDS: Record<AutomationEntityType, readonly string[]> = {
  TASK: [
    'title',
    'descriptionMd',
    'statusId',
    'statusCategory',
    'assigneeUserId',
    'parentTaskId',
    'earliestStartAt',
    'latestStartAt',
    'latestEndAt',
    'estimatedDurationMinutes',
    'actualDurationMinutes',
    'tagIds',
  ],
  EVENT: [
    'title',
    'descriptionMd',
    'location',
    'status',
    'assigneeUserId',
    'isAllDay',
    'blocksCapacity',
    'startsAt',
    'endsAt',
    'travelBeforeMinutes',
    'travelAfterMinutes',
    'tagIds',
  ],
}

/** Die Katalogfelder, auf deren Änderung eine Regel reagieren kann. */
export function changeableFieldsFor(entityType: AutomationEntityType): readonly ConditionField[] {
  return conditionFieldsFor(entityType).filter((field) =>
    SIGNAL_FIELDS[entityType].includes(field.key),
  )
}

export function conditionFieldsFor(entityType: AutomationEntityType): readonly ConditionField[] {
  return entityType === 'TASK' ? TASK_FIELDS : EVENT_FIELDS
}

export function findConditionField(
  entityType: AutomationEntityType,
  key: string,
): ConditionField | null {
  return conditionFieldsFor(entityType).find((field) => field.key === key) ?? null
}

/**
 * Felder, die es nicht mehr gibt, die aber in ausgeschalteten Regeln stehen
 * können (Migration «Priorität weg»: Regeln mit Bedingung oder Auslöser auf
 * der Priorität bleiben erhalten, nur ausgeschaltet).
 */
export const RETIRED_FIELD_LABELS: Readonly<Record<string, string>> = {
  priority: 'Priorität (gibt es nicht mehr)',
}

/**
 * Die Beschriftung eines Felds für Sätze über Regeln: zuerst die der
 * Objektart (wenn bekannt), dann die der anderen, dann ein früheres Feld;
 * sonst der interne Name.
 */
export function fieldLabel(key: string, entityType?: AutomationEntityType): string {
  const kinds: AutomationEntityType[] = entityType
    ? [entityType, ...AUTOMATION_ENTITY_TYPES.filter((kind) => kind !== entityType)]
    : [...AUTOMATION_ENTITY_TYPES]
  for (const kind of kinds) {
    const found = findConditionField(kind, key)
    if (found) return found.label
  }
  return RETIRED_FIELD_LABELS[key] ?? key
}

// ── Operatoren ───────────────────────────────────────────────────────────────

/**
 * Alle Operatoren, die es gibt.
 *
 * Die relativen Datumsoperatoren sind der Grund, warum diese Liste nicht bloss
 * aus Vergleichen besteht: „in weniger als 3 Tagen fällig" lässt sich nicht als
 * fester Zeitpunkt speichern, weil die Regel morgen etwas anderes meinen muss
 * als heute.
 */
export const CONDITION_OPERATORS = [
  'eq',
  'neq',
  'contains',
  'not_contains',
  'starts_with',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'not_in',
  'has_any',
  'has_all',
  'has_none',
  'is_empty',
  'is_not_empty',
  'before',
  'after',
  'on',
  'in_less_than',
  'in_more_than',
  'days_ago_less_than',
  'days_ago_more_than',
] as const

export type ConditionOperator = (typeof CONDITION_OPERATORS)[number]

const BY_TYPE: Record<ConditionFieldType, readonly ConditionOperator[]> = {
  string: ['eq', 'neq', 'contains', 'not_contains', 'starts_with', 'is_empty', 'is_not_empty'],
  number: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'is_empty', 'is_not_empty'],
  boolean: ['eq'],
  enum: ['eq', 'neq', 'in', 'not_in'],
  id: ['eq', 'neq', 'in', 'not_in', 'is_empty', 'is_not_empty'],
  idList: ['has_any', 'has_all', 'has_none', 'is_empty', 'is_not_empty'],
  date: [
    'before',
    'after',
    'on',
    'in_less_than',
    'in_more_than',
    'days_ago_less_than',
    'days_ago_more_than',
    'is_empty',
    'is_not_empty',
  ],
}

export function operatorsFor(type: ConditionFieldType): readonly ConditionOperator[] {
  return BY_TYPE[type]
}

export function supportsOperator(type: ConditionFieldType, operator: ConditionOperator): boolean {
  return BY_TYPE[type].includes(operator)
}

/** Operatoren, die ohne Wert auskommen — bei ihnen muss `value` `null` sein. */
export const VALUELESS_OPERATORS: readonly ConditionOperator[] = ['is_empty', 'is_not_empty']

/** Operatoren, die eine Liste erwarten. */
export const LIST_OPERATORS: readonly ConditionOperator[] = [
  'in',
  'not_in',
  'has_any',
  'has_all',
  'has_none',
]

/** Relative Datumsoperatoren erwarten eine Anzahl **Tage**, kein Datum. */
export const DAY_COUNT_OPERATORS: readonly ConditionOperator[] = [
  'in_less_than',
  'in_more_than',
  'days_ago_less_than',
  'days_ago_more_than',
]

export const OPERATOR_LABELS: Record<ConditionOperator, string> = {
  eq: 'ist',
  neq: 'ist nicht',
  contains: 'enthält',
  not_contains: 'enthält nicht',
  starts_with: 'beginnt mit',
  gt: 'ist grösser als',
  gte: 'ist mindestens',
  lt: 'ist kleiner als',
  lte: 'ist höchstens',
  in: 'ist eines von',
  not_in: 'ist keines von',
  has_any: 'hat mindestens eines von',
  has_all: 'hat alle von',
  has_none: 'hat keines von',
  is_empty: 'ist leer',
  is_not_empty: 'ist gesetzt',
  before: 'liegt vor',
  after: 'liegt nach',
  on: 'liegt am',
  in_less_than: 'liegt in weniger als … Tagen',
  in_more_than: 'liegt in mehr als … Tagen',
  days_ago_less_than: 'liegt weniger als … Tage zurück',
  days_ago_more_than: 'liegt mehr als … Tage zurück',
}
