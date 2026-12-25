import {
  DICTATION_CHANGE_OPS_MODEL,
  DICTATION_DATE_BASES,
  DICTATION_DATE_FIELDS,
  DICTATION_ENTRY_KINDS,
  DICTATION_SHIPMENT_TYPES,
  DICTATION_TARGET_KINDS_MODEL,
  DICTATION_TIME_BASES,
  DICTATION_TIME_FIELDS,
  DICTATION_UNSURE_FIELDS,
  type DictationDateField,
  type DictationModelEntry,
  type DictationModelOutput,
  type DictationTimeField,
  type DictationUnsureField,
} from '@planner/shared'
import { z } from 'zod'

/**
 * Antwortform der KI beim Aufteilen eines Diktats (Structured Outputs).
 *
 * Die Aufzählungen und die flache Form (`dictationModelEntrySchema`) stehen
 * in `@planner/shared` (`shared/src/dictation/model-entry.ts`), weil auch der
 * Browser sie braucht. Hier bleiben die Wire-Form, `toFlatEntry` und das
 * JSON-Schema an die KI. Die Messreihen-Skripte und die Specs importieren
 * weiter aus dieser Datei; deshalb wird die flache Form hier unverändert
 * weitergereicht.
 */
export {
  DICTATION_DATE_BASES,
  DICTATION_DATE_FIELDS,
  DICTATION_ENTRY_KINDS,
  DICTATION_SHIPMENT_TYPES,
  DICTATION_TIME_BASES,
  DICTATION_TIME_FIELDS,
  DICTATION_UNSURE_FIELDS,
  dictationModelEntrySchema,
  dictationModelSchema,
} from '@planner/shared'
export type {
  DictationDateBasis,
  DictationDateField,
  DictationEntryKind,
  DictationModelEntry,
  DictationModelOutput,
  DictationShipmentType,
  DictationTimeBasis,
  DictationTimeField,
  DictationUnsureField,
} from '@planner/shared'

/*
 * Wire-Form: das, was die KI tatsächlich liefert.
 *
 * Die flache Form (in `@planner/shared`) trägt neun Datums- und zwei Uhrzeitobjekte pro
 * Eintrag. Als Schema für Structured Outputs war das zu viel: Anthropic hat
 * die Anfrage mit «The compiled grammar is too large» abgelehnt (Messreihe
 * 02.12.2026). Die Grammatik wächst mit jeder Wiederholung eines Objekts.
 * Deshalb liefert die KI Daten und Uhrzeiten als je eine Liste, in der nur
 * steht, was gesagt wurde; `field` sagt, wohin der Wert gehört. `unsure` ist
 * eine schlichte Textliste. `toFlatOutput` baut daraus wieder die flache
 * Form mit Platzhaltern, mit der alles Weitere arbeitet.
 */
const wireDate = z.strictObject({
  field: z.enum(DICTATION_DATE_FIELDS),
  value: z.string(),
  basis: z.enum(DICTATION_DATE_BASES),
  weekday: z.number().int(),
  offset: z.number().int(),
})

const wireTime = z.strictObject({
  field: z.enum(DICTATION_TIME_FIELDS),
  value: z.string(),
  basis: z.enum(DICTATION_TIME_BASES),
})

export const dictationWireEntrySchema = z.strictObject({
  kind: z.enum(DICTATION_ENTRY_KINDS),
  title: z.string(),
  fragment: z.string(),
  unsure: z.array(z.string()),
  recognitionFixes: z.array(z.strictObject({ heard: z.string(), corrected: z.string() })),
  tags: z.array(z.string()),
  note: z.string(),
  recurrence: z.string(),
  dates: z.array(wireDate),
  times: z.array(wireTime),
  durationMinutes: z.number().int(),
  allDay: z.boolean(),
  showAsFree: z.boolean(),
  location: z.string(),
  quantity: z.string(),
  /* Orte als Liste (Paket D1, Entwurf Orte 10.2): Aufgabe mehrere, Besorgung Hauptort zuerst. */
  places: z.array(z.string()),
  shipmentType: z.enum(DICTATION_SHIPMENT_TYPES),
  merchant: z.string(),
  pickupPlace: z.string(),
  tracking: z.string(),
  /*
   * Änderungen an Bestehendem (`docs/spec-diktat-aendern.md`, 5): nur
   * Skalare, keine neuen Objekte (das Grammatik-Limit wächst mit
   * wiederholten Objekten). Das bisherige Datum bzw. die bisherige Uhrzeit
   * stehen als `targetDate`/`targetTime` in den Listen `dates`/`times`.
   */
  changeOp: z.enum(DICTATION_CHANGE_OPS_MODEL),
  targetKind: z.enum(DICTATION_TARGET_KINDS_MODEL),
  targetTitle: z.string(),
  targetPlace: z.string(),
  shiftMinutes: z.number().int(),
  /* Nur bei CHANGE: Orte, die wegfallen («nicht in Wetzikon»). */
  removePlaces: z.array(z.string()),
  /*
   * Unteraufgaben als Titel: bei TASK alle, bei CHANGE die, die dazukommen.
   * Bewusst eine Textliste wie `places` und kein Verweis zwischen Einträgen
   * (Grammatik-Limit; Zählfehler bei Verweisen).
   */
  steps: z.array(z.string()),
  /*
   * Reihenfolge und Wartezeiten (P4), `stepWaits` gleichlaufend zu `steps`:
   * ein Schalter und eine Zahlenliste statt eines Objekts je Schritt.
   */
  stepsInOrder: z.boolean(),
  stepWaits: z.array(z.number().int()),
})
export type DictationWireEntry = z.infer<typeof dictationWireEntrySchema>

export const dictationWireSchema = z.strictObject({
  entries: z.array(dictationWireEntrySchema),
})
export type DictationWireOutput = z.infer<typeof dictationWireSchema>

const EMPTY_DATE = { value: '', basis: 'NONE', weekday: 0, offset: 0 } as const
const EMPTY_TIME = { value: '', basis: 'NONE' } as const
const UNSURE_FIELD_SET = new Set<string>(DICTATION_UNSURE_FIELDS)

/**
 * Wire-Form → flache Form. Nicht gesagte Daten und Uhrzeiten werden
 * Platzhalter; nennt die KI ein Feld zweimal, gilt die letzte Nennung
 * (Korrekturen im Sprechen stehen hinten). Weichen die Nennungen ab, kommt das
 * Feld zusätzlich in `unsure` (gelb), statt dass eine still wegfällt.
 * Unbekannte Namen in `unsure` fallen weg.
 */
export function toFlatEntry(entry: DictationWireEntry): DictationModelEntry {
  const dates = Object.fromEntries(
    DICTATION_DATE_FIELDS.map((field) => [field, { ...EMPTY_DATE }]),
  ) as Record<DictationDateField, DictationModelEntry['dueDate']>
  const conflicting = new Set<DictationUnsureField>()
  const seen = new Set<string>()
  for (const { field, ...rest } of entry.dates) {
    if (seen.has(field) && JSON.stringify(dates[field]) !== JSON.stringify(rest)) {
      conflicting.add(field)
    }
    seen.add(field)
    dates[field] = rest
  }
  const times = Object.fromEntries(
    DICTATION_TIME_FIELDS.map((field) => [field, { ...EMPTY_TIME }]),
  ) as Record<DictationTimeField, DictationModelEntry['startTime']>
  for (const { field, ...rest } of entry.times) {
    if (seen.has(field) && JSON.stringify(times[field]) !== JSON.stringify(rest)) {
      conflicting.add(field)
    }
    seen.add(field)
    times[field] = rest
  }
  const { dates: _dates, times: _times, unsure, ...scalars } = entry
  const named = unsure.filter((name): name is DictationUnsureField => UNSURE_FIELD_SET.has(name))
  return {
    ...scalars,
    unsure: [...named, ...[...conflicting].filter((field) => !named.includes(field))],
    ...dates,
    ...times,
  }
}

export function toFlatOutput(output: DictationWireOutput): DictationModelOutput {
  return { entries: output.entries.map(toFlatEntry) }
}

/** Schlüsselwörter, die Structured Outputs versteht und die wir senden. */
const KEPT_KEYWORDS = new Set([
  'type',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'enum',
  'const',
  'description',
])

/**
 * Schlüsselwörter, die Structured Outputs nicht unterstützt (bzw. die nichts
 * einschränken). Sie werden still entfernt; die Prüfung übernimmt `safeParse`.
 */
const DROPPED_KEYWORDS = new Set([
  '$schema',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'minItems',
  'maxItems',
  'uniqueItems',
  'default',
])

type JsonSchema = { [key: string]: unknown }

function strictify(node: JsonSchema, path: string): JsonSchema {
  const out: JsonSchema = {}
  for (const [key, value] of Object.entries(node)) {
    if (DROPPED_KEYWORDS.has(key)) continue
    if (!KEPT_KEYWORDS.has(key)) {
      // anyOf/oneOf/allOf/$ref/... sollen hier nie vorkommen. Lieber laut
      // scheitern, als ein Schema zu senden, das die Grenzen sprengt.
      throw new Error(`Diktat-Schema: nicht vorgesehenes Schlüsselwort «${key}» bei ${path}`)
    }
    if (key === 'properties') {
      const props = value as Record<string, JsonSchema>
      out.properties = Object.fromEntries(
        Object.entries(props).map(([name, child]) => [name, strictify(child, `${path}.${name}`)]),
      )
    } else if (key === 'items') {
      out.items = strictify(value as JsonSchema, `${path}[]`)
    } else {
      out[key] = value
    }
  }
  if (out.type === 'object') {
    const keys = Object.keys((out.properties as JsonSchema | undefined) ?? {})
    out.additionalProperties = false
    out.required = keys
  }
  return out
}

let cachedJsonSchema: JsonSchema | undefined

/**
 * Das JSON-Schema für `output_config.format = { type: 'json_schema', schema }`.
 *
 * Bei jedem Aufruf dasselbe Objekt (gleiche Schlüsselreihenfolge, also
 * bytegleich serialisiert): Anthropic speichert kompilierte Schemas
 * 24 Stunden zwischen, und ein bytegleicher Request bleibt cachebar.
 */
export function dictationJsonSchema(): JsonSchema {
  if (!cachedJsonSchema) {
    const raw = z.toJSONSchema(dictationWireSchema, {
      target: 'draft-2020-12',
      io: 'output',
      reused: 'inline',
      unrepresentable: 'throw',
    }) as JsonSchema
    cachedJsonSchema = deepFreeze(strictify(raw, '$'))
  }
  return cachedJsonSchema
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}
