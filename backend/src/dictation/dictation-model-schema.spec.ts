import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  type DictationModelEntry,
  type DictationWireEntry,
  dictationJsonSchema,
  dictationModelSchema,
  dictationWireSchema,
  toFlatEntry,
} from './dictation-model-schema'

/** `JSON.stringify(dictationJsonSchema())` der Messreihe 02.12.2026, vor dem Umzug nach /shared. */
const MESSREIHE_SCHEMA_SHA256 = '257d3418f915219ac812e480466751d08fd7fa84d28c43c5019f7daf300e0a24'
const MESSREIHE_SCHEMA_LENGTH = 2210

type Node = Record<string, unknown>

/** Alle Teilschemas mit ihrem Pfad. */
function walk(node: Node, path = '$', out: Array<[string, Node]> = []): Array<[string, Node]> {
  out.push([path, node])
  const props = node.properties as Record<string, Node> | undefined
  if (props) for (const [key, child] of Object.entries(props)) walk(child, `${path}.${key}`, out)
  if (node.items) walk(node.items as Node, `${path}[]`, out)
  return out
}

const NONE_DATE = { value: '', basis: 'NONE', weekday: 0, offset: 0 } as const
const NONE_TIME = { value: '', basis: 'NONE' } as const

/** Von Hand geschriebener Eintrag: «Morgen um halb drei Zahnarzt». */
const sampleEntry: DictationModelEntry = {
  kind: 'EVENT',
  title: 'Zahnarzt',
  fragment: 'Morgen um halb drei Zahnarzt',
  unsure: [],
  recognitionFixes: [],
  tags: [],
  priority: 'NONE',
  note: '',
  recurrence: '',
  dueDate: NONE_DATE,
  onDate: NONE_DATE,
  fromDate: NONE_DATE,
  date: { value: '2026-12-03', basis: 'TODAY_OFFSET', weekday: 0, offset: 1 },
  endDate: NONE_DATE,
  startTime: { value: '14:30', basis: 'BARE' },
  endTime: NONE_TIME,
  durationMinutes: 0,
  allDay: false,
  showAsFree: false,
  location: '',
  quantity: '',
  shop: '',
  neededBy: NONE_DATE,
  shipmentType: 'NONE',
  merchant: '',
  pickupPlace: '',
  tracking: '',
  expectedOn: NONE_DATE,
  pickupUntil: NONE_DATE,
  sendBy: NONE_DATE,
}

/** Dasselbe in der Wire-Form, wie die KI es liefert. */
const sampleWire: DictationWireEntry = {
  kind: 'EVENT',
  title: 'Zahnarzt',
  fragment: 'Morgen um halb drei Zahnarzt',
  unsure: [],
  recognitionFixes: [],
  tags: [],
  priority: 'NONE',
  note: '',
  recurrence: '',
  dates: [{ field: 'date', value: '2026-12-03', basis: 'TODAY_OFFSET', weekday: 0, offset: 1 }],
  times: [{ field: 'startTime', value: '14:30', basis: 'BARE' }],
  durationMinutes: 0,
  allDay: false,
  showAsFree: false,
  location: '',
  quantity: '',
  shop: '',
  shipmentType: 'NONE',
  merchant: '',
  pickupPlace: '',
  tracking: '',
}

describe('dictationJsonSchema', () => {
  const schema = dictationJsonSchema() as Node
  const nodes = walk(schema)

  it('enthält weder anyOf/oneOf/allOf noch $ref', () => {
    const text = JSON.stringify(schema)
    for (const keyword of ['anyOf', 'oneOf', 'allOf', '$ref', '$defs', 'nullable']) {
      expect(text).not.toContain(`"${keyword}"`)
    }
  })

  it('setzt an jedem Objekt additionalProperties:false und alle Felder als required', () => {
    const objects = nodes.filter(([, node]) => node.type === 'object')
    // Wurzel, Eintrag, Datum, Uhrzeit, Erkennungskorrektur
    expect(objects.length).toBe(5)
    for (const [path, node] of objects) {
      expect(node.additionalProperties, path).toBe(false)
      const keys = Object.keys(node.properties as Node)
      expect([...(node.required as string[])].sort(), path).toEqual([...keys].sort())
    }
  })

  it('enthält keine Einschränkungen, die Structured Outputs nicht kennt', () => {
    const unsupported = [
      'minimum',
      'maximum',
      'minLength',
      'maxLength',
      'pattern',
      'format',
      'minItems',
      'maxItems',
      '$schema',
    ]
    for (const [path, node] of nodes) {
      for (const keyword of unsupported) expect(node, path).not.toHaveProperty(keyword)
    }
  })

  it('liefert bei jedem Aufruf dasselbe, bytegleiche Schema', () => {
    expect(JSON.stringify(dictationJsonSchema())).toBe(JSON.stringify(schema))
  })

  it('beschreibt die Wire-Form (Daten und Uhrzeiten als Listen)', () => {
    const entry = (schema.properties as Record<string, Node>).entries!.items as Node
    expect(Object.keys(entry.properties as Node).sort()).toEqual(Object.keys(sampleWire).sort())
  })

  it('enthält das Datumsobjekt nur einmal (die Grammatik wächst mit jeder Wiederholung)', () => {
    const text = JSON.stringify(schema)
    expect(text.match(/"TODAY_OFFSET"/g)).toHaveLength(1)
  })

  /*
   * Die Messreihe vom 02.12.2026 (32 Diktate, alle richtig) lief mit genau
   * diesem Schema. Seit die flache Form in `@planner/shared` liegt, baut das
   * Backend die Wire-Form aus den Aufzählungen dort. Ändert sich daran etwas,
   * ändert sich, was die KI bekommt; dann gehört eine neue Messung dazu, und
   * erst danach eine neue Prüfsumme.
   */
  it('Schema an die KI ist bytegleich zur Messreihe', () => {
    const text = JSON.stringify(dictationJsonSchema())
    expect(text).toHaveLength(MESSREIHE_SCHEMA_LENGTH)
    expect(createHash('sha256').update(text).digest('hex')).toBe(MESSREIHE_SCHEMA_SHA256)
  })
})

describe('toFlatEntry', () => {
  it('ergibt die flache Form mit Platzhaltern', () => {
    expect(toFlatEntry(sampleWire)).toEqual(sampleEntry)
    expect(dictationWireSchema.safeParse({ entries: [sampleWire] }).success).toBe(true)
  })

  it('nimmt bei doppelt genanntem Feld die letzte Nennung und filtert unbekannte unsure-Namen', () => {
    const flat = toFlatEntry({
      ...sampleWire,
      unsure: ['date', 'erfunden'],
      dates: [
        { field: 'date', value: '2026-12-08', basis: 'WEEKDAY', weekday: 2, offset: 0 },
        { field: 'date', value: '2026-12-04', basis: 'WEEKDAY', weekday: 5, offset: 0 },
      ],
    })
    expect(flat.date).toEqual({ value: '2026-12-04', basis: 'WEEKDAY', weekday: 5, offset: 0 })
    expect(flat.unsure).toEqual(['date'])
  })

  it('zwei abweichende Nennungen desselben Felds: die letzte gilt, das Feld wird unsicher', () => {
    const flat = toFlatEntry({
      ...sampleWire,
      unsure: [],
      dates: [
        { field: 'dueDate', value: '2026-12-08', basis: 'WEEKDAY', weekday: 2, offset: 0 },
        { field: 'dueDate', value: '2026-12-04', basis: 'WEEKDAY', weekday: 5, offset: 0 },
      ],
      times: [
        { field: 'startTime', value: '14:00', basis: 'EXACT' },
        { field: 'startTime', value: '14:00', basis: 'EXACT' },
      ],
    })
    expect(flat.dueDate.value).toBe('2026-12-04')
    // Gleiche Doppelnennung (startTime) ist kein Widerspruch.
    expect(flat.unsure).toEqual(['dueDate'])
  })
})

describe('dictationModelSchema', () => {
  it('liest einen von Hand geschriebenen Eintrag', () => {
    const parsed = dictationModelSchema.safeParse({ entries: [sampleEntry] })
    expect(parsed.success).toBe(true)
  })

  it('liest eine leere Antwort', () => {
    expect(dictationModelSchema.safeParse({ entries: [] }).success).toBe(true)
  })

  it('lehnt fehlende Felder, fremde Felder und null ab', () => {
    const { tracking: _omit, ...missing } = sampleEntry
    expect(dictationModelSchema.safeParse({ entries: [missing] }).success).toBe(false)
    expect(
      dictationModelSchema.safeParse({ entries: [{ ...sampleEntry, reasoning: 'x' }] }).success,
    ).toBe(false)
    expect(
      dictationModelSchema.safeParse({ entries: [{ ...sampleEntry, note: null }] }).success,
    ).toBe(false)
  })
})
