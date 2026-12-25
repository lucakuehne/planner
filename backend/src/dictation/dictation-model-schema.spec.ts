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

/**
 * `JSON.stringify(dictationJsonSchema())` der Messreihe 02.12.2026, vor dem
 * Umzug nach /shared. So lief die Messreihe (21 Eigenschaften je Eintrag,
 * 5 Objekte, 46 Enum-Werte); als Beleg stehen gelassen.
 */
export const MESSREIHE_2026_12_02_SHA256 =
  '257d3418f915219ac812e480466751d08fd7fa84d28c43c5019f7daf300e0a24'
export const MESSREIHE_2026_12_02_LENGTH = 2210

/**
 * Das erweiterte Schema mit Änderungen an Bestehendem
 * (`docs/spec-diktat-aendern.md`, 5): 26 Eigenschaften je Eintrag, weiter
 * 5 Objekte, 57 Enum-Werte, 2553 Zeichen. Als Beleg stehen gelassen.
 */
export const SCHEMA_2026_12_14_LENGTH = 2553

/**
 * Ohne Priorität (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 10.1, R1a):
 * 25 Eigenschaften je Eintrag, weiter 5 Objekte, 52 Enum-Werte, 87 Zeichen
 * weniger als am 14.12.2026. Eine reine Verkleinerung (kein neues Objekt,
 * keine neue Liste); die Grammatik kann dadurch nur kleiner werden. **Noch
 * nicht gegen die API gemessen; vor dem Produktivbetrieb Messreihe nach Ja
 * des Nutzers.**
 */
const SCHEMA_OHNE_PRIORITAET_SHA256 =
  '8233e14b74552223c16e362d64f6c3d68560c6445b13afd718b845cf4cc5a259'
const SCHEMA_OHNE_PRIORITAET_LENGTH = 2466

/**
 * Orte im Diktat (Paket D1, Entwurf Orte 10.2): `shop` wird die Textliste
 * `places`, `targetShop` heisst `targetPlace`, neu die Textliste
 * `removePlaces`. 26 Eigenschaften je Eintrag, weiter 5 Objekte und
 * 52 Enum-Werte, 104 Zeichen mehr als ohne Priorität. Listen von Texten gab es
 * schon (`tags`, `unsure`); kein neues Objekt. **Noch nicht gegen die API
 * gemessen; die Messreihe läuft nach Ja des Nutzers.**
 */
const SCHEMA_ORTE_SHA256 = 'a40eac9d16a1889245ed34825c38632731429bab343904e218098b9aa82f579d'
const SCHEMA_ORTE_LENGTH = 2570

/**
 * Unteraufgaben im Diktat (24.12.2026): neu die Textliste `steps` am Ende.
 * 27 Eigenschaften je Eintrag, weiter 5 Objekte und 52 Enum-Werte, 59 Zeichen
 * mehr. Die Messreihe dazu hat der Nutzer bewilligt; sie läuft gesondert.
 */
const SCHEMA_STEPS_SHA256 = '046139e0b9774bbbb8e59c7e610f18d16ab65b145c4b53ffefb790adaa42c007'
const SCHEMA_STEPS_LENGTH = 2629

/**
 * Reihenfolge und Wartezeiten (P4): der Schalter `stepsInOrder` und die
 * Zahlenliste `stepWaits` am Ende. 29 Eigenschaften je Eintrag, weiter
 * 5 Objekte und 52 Enum-Werte, 117 Zeichen mehr. Die Grammatik dieses Schemas
 * hat das Tor vom 25.12.2026 bestanden; die Messreihe (Version 7) steht aus.
 */
const SCHEMA_ABLAUF_SHA256 = 'd1c388bc2c555de785535d576d16581f70a4d944392bff5c756f8ca04a2281ac'
const SCHEMA_ABLAUF_LENGTH = 2746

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
  places: [],
  neededBy: NONE_DATE,
  shipmentType: 'NONE',
  merchant: '',
  pickupPlace: '',
  tracking: '',
  expectedOn: NONE_DATE,
  pickupUntil: NONE_DATE,
  sendBy: NONE_DATE,
  changeOp: 'NONE',
  targetKind: 'NONE',
  targetTitle: '',
  targetPlace: '',
  shiftMinutes: 0,
  removePlaces: [],
  steps: [],
  stepsInOrder: false,
  stepWaits: [],
  targetDate: NONE_DATE,
  targetTime: NONE_TIME,
}

/** Dasselbe in der Wire-Form, wie die KI es liefert. */
const sampleWire: DictationWireEntry = {
  kind: 'EVENT',
  title: 'Zahnarzt',
  fragment: 'Morgen um halb drei Zahnarzt',
  unsure: [],
  recognitionFixes: [],
  tags: [],
  note: '',
  recurrence: '',
  dates: [{ field: 'date', value: '2026-12-03', basis: 'TODAY_OFFSET', weekday: 0, offset: 1 }],
  times: [{ field: 'startTime', value: '14:30', basis: 'BARE' }],
  durationMinutes: 0,
  allDay: false,
  showAsFree: false,
  location: '',
  quantity: '',
  places: [],
  shipmentType: 'NONE',
  merchant: '',
  pickupPlace: '',
  tracking: '',
  changeOp: 'NONE',
  targetKind: 'NONE',
  targetTitle: '',
  targetPlace: '',
  shiftMinutes: 0,
  removePlaces: [],
  steps: [],
  stepsInOrder: false,
  stepWaits: [],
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
    expect(Object.keys(entry.properties as Node)).toHaveLength(29)
    expect(entry.properties).not.toHaveProperty('priority')
  })

  it('Änderungen und Schritte: Skalare und einfache Listen am Ende, bisheriges Datum und Uhrzeit in den Listen', () => {
    const entry = (schema.properties as Record<string, Node>).entries!.items as Node
    const keys = Object.keys(entry.properties as Node)
    expect(keys.slice(-9)).toEqual([
      'changeOp',
      'targetKind',
      'targetTitle',
      'targetPlace',
      'shiftMinutes',
      'removePlaces',
      'steps',
      'stepsInOrder',
      'stepWaits',
    ])
    const props = entry.properties as Record<string, Node>
    // Orte als Liste von Texten (wie tags und unsure), kein neues Objekt.
    for (const key of ['places', 'removePlaces', 'steps', 'tags', 'unsure']) {
      expect(props[key], key).toEqual({ type: 'array', items: { type: 'string' } })
    }
    expect(props.stepsInOrder).toEqual({ type: 'boolean' })
    expect(props.stepWaits).toEqual({ type: 'array', items: { type: 'integer' } })
    expect(props).not.toHaveProperty('shop')
    expect(props).not.toHaveProperty('targetShop')
    const text = JSON.stringify(schema)
    expect(text).toContain('"targetDate"')
    expect(text).toContain('"targetTime"')
  })

  it('enthält das Datumsobjekt nur einmal (die Grammatik wächst mit jeder Wiederholung)', () => {
    const text = JSON.stringify(schema)
    expect(text.match(/"TODAY_OFFSET"/g)).toHaveLength(1)
  })

  /*
   * Die Messreihe vom 02.12.2026 (32 Diktate, alle richtig) lief mit dem
   * Schema `MESSREIHE_2026_12_02_*`. Die Erweiterung um Änderungen
   * (14.12.2026) ändert, was die KI bekommt: +343 Zeichen, keine neuen
   * Objekte. Der Wegfall der Priorität (R1a) nimmt wieder 87 Zeichen und
   * 5 Enum-Werte weg; die Orte (D1) bringen 104 Zeichen und eine Textliste
   * dazu, die Unteraufgaben 59 Zeichen und eine weitere, Reihenfolge und
   * Wartezeiten 117 Zeichen, einen Schalter und eine Zahlenliste. Ändert sich das Schema
   * erneut, gehört wieder eine Messung dazu, und erst danach eine neue
   * Prüfsumme.
   */
  it('Schema an die KI ist bytegleich zum Stand mit Reihenfolge und Wartezeiten', () => {
    const text = JSON.stringify(dictationJsonSchema())
    expect(text).toHaveLength(SCHEMA_ABLAUF_LENGTH)
    expect(createHash('sha256').update(text).digest('hex')).toBe(SCHEMA_ABLAUF_SHA256)
    expect(text.length - SCHEMA_STEPS_LENGTH).toBe(117)
    expect(SCHEMA_ABLAUF_SHA256).not.toBe(SCHEMA_STEPS_SHA256)
    expect(SCHEMA_STEPS_LENGTH - SCHEMA_ORTE_LENGTH).toBe(59)
    expect(SCHEMA_STEPS_SHA256).not.toBe(SCHEMA_ORTE_SHA256)
    expect(SCHEMA_ORTE_LENGTH - SCHEMA_OHNE_PRIORITAET_LENGTH).toBe(104)
    expect(SCHEMA_2026_12_14_LENGTH - SCHEMA_OHNE_PRIORITAET_LENGTH).toBe(87)
    expect(SCHEMA_STEPS_LENGTH - MESSREIHE_2026_12_02_LENGTH).toBe(419)
    expect(SCHEMA_OHNE_PRIORITAET_SHA256).not.toBe(SCHEMA_ORTE_SHA256)
    expect(MESSREIHE_2026_12_02_SHA256).not.toBe(SCHEMA_ORTE_SHA256)
  })
})

describe('toFlatEntry', () => {
  it('reicht Reihenfolge und Wartezeiten durch', () => {
    const wire = { ...sampleWire, stepsInOrder: true, stepWaits: [60, 0], unsure: ['stepWaits'] }
    expect(toFlatEntry(wire)).toMatchObject({
      stepsInOrder: true,
      stepWaits: [60, 0],
      unsure: ['stepWaits'],
    })
  })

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

describe('toFlatEntry: Änderungen', () => {
  it('übernimmt Skalare und bisheriges Datum bzw. Uhrzeit', () => {
    const flat = toFlatEntry({
      ...sampleWire,
      kind: 'CHANGE',
      changeOp: 'UPDATE',
      targetKind: 'EVENT',
      targetTitle: 'Physio',
      targetPlace: '',
      shiftMinutes: 60,
      dates: [
        { field: 'targetDate', value: '2026-12-03', basis: 'WEEKDAY', weekday: 4, offset: 0 },
      ],
      times: [{ field: 'targetTime', value: '14:00', basis: 'BARE' }],
    })
    expect(flat).toMatchObject({
      changeOp: 'UPDATE',
      targetKind: 'EVENT',
      targetTitle: 'Physio',
      shiftMinutes: 60,
      targetDate: { value: '2026-12-03', basis: 'WEEKDAY', weekday: 4, offset: 0 },
      targetTime: { value: '14:00', basis: 'BARE' },
      date: NONE_DATE,
      startTime: NONE_TIME,
    })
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

  it('liest einen gespeicherten Eintrag ohne die Änderungsfelder (Platzhalter)', () => {
    const {
      changeOp: _a,
      targetKind: _b,
      targetTitle: _c,
      targetPlace: _d,
      shiftMinutes: _e,
      targetDate: _f,
      targetTime: _g,
      removePlaces: _h,
      steps: _i,
      stepsInOrder: _j,
      stepWaits: _k,
      ...old
    } = sampleEntry
    const parsed = dictationModelSchema.parse({ entries: [old] })
    expect(parsed.entries[0]).toEqual(sampleEntry)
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
