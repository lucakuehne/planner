import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { errandSteps, placeRefs, resolveShopQuery, shopRefKey } from '@planner/shared'
import {
  average,
  type CaseResult,
  contextOf,
  type EvalCase,
  type EvalDataset,
  type ExpectedEntry,
  loadDataset,
  median,
  newestRunFile,
  type RunFile,
} from './eval-common'

/**
 * Bewertet eine Ergebnisdatei der Messreihe gegen `dataset.json` (und, falls
 * vorhanden, die eigenen Fälle aus `dataset.local.json`).
 *
 * Aufruf: `score.ts [ergebnisdatei]`, ohne Angabe die neueste `results/run-*.json`.
 * Schreibt `score-<zeitstempel>.md` neben die Ergebnisdatei. Die Regeln
 * stehen in README.md («Wie der Bewerter die Angaben liest»).
 */

// ── Hilfen ──────────────────────────────────────────────────────────────────

type Entry = Record<string, unknown>

interface Check {
  /** Prüfart für die Auswertung, etwa `kind`, `date.code`, `shop`. */
  type: string
  label: string
  ok: boolean
  expected: string
  got: string
  /** Feld fehlt im Modellschema: zählt nicht als Fehler des Modells. */
  gap?: boolean
}

interface CaseScore {
  id: string
  focus: string[]
  /** SCORED: bewertet; ERROR: API-Fehler, nicht bewertet; MISSING: nicht gelaufen. */
  status: 'SCORED' | 'ERROR' | 'MISSING'
  note: string
  checks: Check[]
  unmatchedEntries: number
}

/** Eszett (U+00DF), als Escape, damit die Quelle selbst keines enthält. */
const ESZETT = String.fromCharCode(0xdf)

/** Klein, ohne Rand, «ä» = «ae», Eszett = ss, Akzente weg, Leerraum zusammengefasst. */
function norm(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replaceAll(ESZETT, 'ss')
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
}

function show(value: unknown): string {
  if (value === undefined) return '(fehlt)'
  if (typeof value === 'string') return value === '' ? '""' : value
  return JSON.stringify(value)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Platzhalter laut Modellschema: "", 0, NONE, false, [], [0, 0], Datum/Uhrzeit mit basis NONE. */
function isPlaceholder(value: unknown): boolean {
  if (value === undefined || value === null) return true
  if (value === '' || value === 0 || value === 'NONE' || value === false) return true
  // Auch `stepWaits` aus lauter Nullen sagt nichts.
  if (Array.isArray(value)) return value.every((part) => part === 0)
  if (isObject(value) && 'basis' in value) {
    return value.basis === 'NONE' && (value.value === '' || value.value === undefined)
  }
  return false
}

// ── Mengen ──────────────────────────────────────────────────────────────────

const NUMBER_WORDS: Record<string, number> = {
  ein: 1,
  eine: 1,
  einen: 1,
  eins: 1,
  zwei: 2,
  drei: 3,
  vier: 4,
  fuenf: 5,
  sechs: 6,
  sieben: 7,
  acht: 8,
  neun: 9,
  zehn: 10,
  elf: 11,
  zwoelf: 12,
}

/** «2 Liter» → 2 und «Liter»; «zwei Liter» ebenso; "" → 0 und "". */
function parseQuantity(raw: unknown): { amount: number; unit: string } | undefined {
  if (typeof raw === 'number') return { amount: raw, unit: '' }
  if (typeof raw !== 'string') return undefined
  const text = raw.trim()
  if (text === '') return { amount: 0, unit: '' }
  const digits = /^(\d+(?:[.,]\d+)?)\s*(.*)$/.exec(text)
  if (digits) {
    return { amount: Number(digits[1]!.replace(',', '.')), unit: cleanUnit(digits[2]!) }
  }
  const [first = '', ...rest] = text.split(/\s+/)
  const word = NUMBER_WORDS[norm(first)]
  if (word !== undefined) return { amount: word, unit: cleanUnit(rest.join(' ')) }
  return { amount: Number.NaN, unit: text }
}

function cleanUnit(unit: string): string {
  return unit.trim().replace(/\.$/, '')
}

// ── Felder ──────────────────────────────────────────────────────────────────

/**
 * Wert eines Felds aus dem Modelleintrag. Die im Datensatz angenommenen
 * Namen werden auf das Modellschema abgebildet (README, «Angenommene
 * Feldnamen»): busy = !showAsFree, quantity/unit aus dem Mengentext,
 * description = note. `gap` heisst: das Feld gibt es im Modell nicht.
 */
function fieldOf(entry: Entry, name: string): { value: unknown; gap: boolean } {
  switch (name) {
    case 'busy':
      if (typeof entry.showAsFree === 'boolean') return { value: !entry.showAsFree, gap: false }
      return { value: undefined, gap: !('busy' in entry) }
    case 'quantity':
    case 'unit': {
      const parsed = parseQuantity(entry.quantity)
      if (!parsed) return { value: undefined, gap: !('quantity' in entry) }
      return { value: name === 'quantity' ? parsed.amount : parsed.unit, gap: false }
    }
    case 'description':
      if ('description' in entry) return { value: entry.description, gap: false }
      return { value: entry.note, gap: !('note' in entry) }
    // Läufe vor den Orten im Diktat (Paket D1) kannten nur einen Laden.
    case 'places':
      if ('places' in entry) return { value: entry.places, gap: false }
      if (typeof entry.shop === 'string') {
        return { value: entry.shop.trim() === '' ? [] : [entry.shop], gap: false }
      }
      return { value: undefined, gap: true }
    case 'targetPlace':
      if ('targetPlace' in entry) return { value: entry.targetPlace, gap: false }
      return { value: entry.targetShop, gap: !('targetShop' in entry) }
    default:
      return { value: entry[name], gap: !(name in entry) }
  }
}

const SHOP_FIELDS = new Set(['shop', 'merchant', 'pickupPlace', 'targetShop', 'targetPlace'])
/** Listen von Orten (Paket D1): jeder erwartete Ort muss einem gelieferten entsprechen. */
const PLACE_LIST_FIELDS = new Set(['places', 'removePlaces'])
/** Unteraufgaben: kurze Texte, deren genauen Wortlaut die KI wählen darf. */
const STEP_LIST_FIELD = 'steps'
/** Wartezeiten, gleichlaufend zu `steps`. */
const STEP_WAIT_FIELD = 'stepWaits'
const ONLINE_MARK = /\s*\(\s*online\s*\)\s*$/i
const TIME_FIELDS = new Set(['startTime', 'endTime', 'targetTime'])

function makeShopMatcher(shopNames: readonly string[]) {
  const shops = shopNames.map((name) => ({ id: name, name }))
  return (raw: unknown, expectedRaw: string): boolean => {
    // Der Zusatz «(online)» (Paket D1) gehört nicht zum Namen.
    if (typeof raw !== 'string') return false
    const gotOnline = ONLINE_MARK.test(raw)
    const wantOnline = ONLINE_MARK.test(expectedRaw)
    const got = raw.replace(ONLINE_MARK, '')
    const expected = expectedRaw.replace(ONLINE_MARK, '')
    if (got.trim() === '') return false
    // Verlangt die Erwartung «(online)», muss das Modell den Ort so markieren.
    if (wantOnline && !gotOnline) return false
    const want = resolveShopQuery(expected, shops)
    const have = resolveShopQuery(got, shops)
    if (want.kind === 'MATCH') return have.kind === 'MATCH' && have.shopId === want.shopId
    // Ein neuer Ort mit «(online)», den die Erwartung nicht so kennt, würde als
    // Online-Ort angelegt: falsch. Bei bekannten Orten behält die App die Art.
    if (gotOnline && !wantOnline) return false
    if (want.kind === 'NEW') return have.kind === 'NEW' && norm(got) === norm(expected)
    return have.kind === 'AMBIGUOUS' && norm(got) === norm(expected)
  }
}

type ShopMatcher = ReturnType<typeof makeShopMatcher>

/**
 * Ein Ort einer Liste: Name wie die Läden aufgelöst, samt Prüfung des
 * Zusatzes «(online)» (siehe `makeShopMatcher`).
 */
function placeEquals(got: unknown, expected: string, shopEq: ShopMatcher): boolean {
  return shopEq(got, expected)
}

/** Gleiche Anzahl, und jeder erwartete Ort findet einen eigenen gelieferten. */
function placeListEquals(got: unknown, expected: readonly string[], shopEq: ShopMatcher) {
  if (!Array.isArray(got) || got.length !== expected.length) return false
  const left = [...got]
  for (const want of expected) {
    const index = left.findIndex((value) => placeEquals(value, want, shopEq))
    if (index < 0) return false
    left.splice(index, 1)
  }
  return true
}

/**
 * Gleiche Anzahl Unteraufgaben, und jeder erwartete Text (oder eine seiner
 * Varianten) steht im gelieferten Punkt an derselben Stelle: Die gesagte
 * Reihenfolge gehört zum Ergebnis.
 */
function stepListEquals(got: unknown, expected: readonly unknown[]): boolean {
  if (!Array.isArray(got) || got.length !== expected.length) return false
  return expected.every((want, i) => {
    const text = norm(String(got[i]))
    return (Array.isArray(want) ? want : [want]).some((v) => text.includes(norm(String(v))))
  })
}

/** Stelle für Stelle gleich, nie als Menge; fehlende am Schluss sind 0. */
function stepWaitsEqual(got: unknown, expected: readonly unknown[]): boolean {
  if (!Array.isArray(got)) return false
  const length = Math.max(got.length, expected.length)
  return Array.from({ length }, (_, i) => (got[i] ?? 0) === (expected[i] ?? 0)).every(Boolean)
}

function scalarEquals(field: string, got: unknown, expected: unknown, shopEq: ShopMatcher) {
  if (SHOP_FIELDS.has(field) && typeof expected === 'string') return shopEq(got, expected)
  if (field === 'tracking' && typeof expected === 'string') {
    const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
    return typeof got === 'string' && key(got) === key(expected)
  }
  if (typeof expected === 'string') return typeof got === 'string' && norm(got) === norm(expected)
  return got === expected
}

function matchValue(field: string, got: unknown, expected: unknown, shopEq: ShopMatcher): boolean {
  if (PLACE_LIST_FIELDS.has(field)) {
    const one = (option: unknown) =>
      typeof option === 'string'
        ? placeListEquals(got, [option], shopEq)
        : Array.isArray(option) && placeListEquals(got, option.map(String), shopEq)
    if (isObject(expected) && Array.isArray(expected.any)) return expected.any.some(one)
    if (isObject(expected) && expected.empty === true) return isPlaceholder(got)
    if (isObject(expected) && expected.nonEmpty === true) return !isPlaceholder(got)
    return one(expected)
  }
  if (field === STEP_LIST_FIELD && Array.isArray(expected)) return stepListEquals(got, expected)
  if (field === STEP_WAIT_FIELD && Array.isArray(expected)) return stepWaitsEqual(got, expected)
  if (Array.isArray(expected)) {
    if (!Array.isArray(got)) return false
    const a = new Set(got.map((v) => norm(String(v))))
    const b = new Set(expected.map((v) => norm(String(v))))
    return a.size === b.size && [...b].every((v) => a.has(v))
  }
  if (isObject(expected)) {
    if (Array.isArray(expected.any)) {
      return expected.any.some((option) => scalarEquals(field, got, option, shopEq))
    }
    if (Array.isArray(expected.contains)) {
      return (
        typeof got === 'string' &&
        expected.contains.some((part) => norm(got).includes(norm(String(part))))
      )
    }
    if (expected.empty === true) return isPlaceholder(got)
    if (expected.nonEmpty === true) return !isPlaceholder(got)
  }
  return scalarEquals(field, got, expected, shopEq)
}

// ── Daten (Kalender) ────────────────────────────────────────────────────────

const WEEKDAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']

const toUtc = (date: string) => new Date(`${date}T00:00:00Z`)
const fmt = (date: Date) => date.toISOString().slice(0, 10)

function addDays(date: string, days: number): string {
  const d = toUtc(date)
  d.setUTCDate(d.getUTCDate() + days)
  return fmt(d)
}

/** ISO-Wochentag 1 (Montag) bis 7 (Sonntag). */
const isoWeekday = (date: string) => ((toUtc(date).getUTCDay() + 6) % 7) + 1
const mondayOf = (date: string) => addDays(date, 1 - isoWeekday(date))

function isValidDate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(toUtc(value).getTime()) &&
    fmt(toUtc(value)) === value
  )
}

interface ModelDate {
  value: string
  basis: string
  weekday: number
  offset: number
}

/**
 * Das Datum, das der Code aus der Basis des Modells rechnet (Regeln aus
 * «Zeitangaben» im Entwurf). Anfangsfelder lesen WEEKEND/NEXT_WEEK als
 * Samstag bzw. Montag, Endfelder als Sonntag. NO_YEAR und DAY_ONLY nehmen
 * Tag (und Monat) aus dem Wert des Modells und suchen das nächste Vorkommen
 * ab heute; ABSOLUTE und OTHER übernehmen den Wert des Modells.
 */
function resolveDate(
  field: string,
  m: ModelDate,
  today: string,
  endFields: ReadonlySet<string>,
): string | null {
  const isEnd = endFields.has(field)
  const monday = mondayOf(today)
  const weekdayOk = Number.isInteger(m.weekday) && m.weekday >= 1 && m.weekday <= 7
  switch (m.basis) {
    case 'TODAY_OFFSET':
      return addDays(today, m.offset)
    case 'WEEKDAY': {
      if (!weekdayOk) return null
      let ahead = (m.weekday - isoWeekday(today) + 7) % 7
      if (ahead === 0) ahead = 7
      return addDays(today, ahead)
    }
    case 'THIS_WEEKDAY':
      return weekdayOk ? addDays(monday, m.weekday - 1) : null
    case 'NEXT_WEEKDAY':
      return weekdayOk ? addDays(monday, 7 + m.weekday - 1) : null
    case 'WEEKEND':
      return addDays(monday, 7 * m.offset + (isEnd ? 6 : 5))
    case 'WEEK_END':
      return addDays(monday, 7 * m.offset + 4)
    case 'NEXT_WEEK':
      return addDays(monday, 7 * Math.max(1, m.offset) + (isEnd ? 6 : 0))
    case 'NEXT_WEEK_START':
      return addDays(monday, 7 * Math.max(1, m.offset))
    case 'WEEKS_OFFSET':
      return addDays(today, 7 * m.offset)
    case 'MONTH_END': {
      const t = toUtc(today)
      return fmt(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + m.offset + 1, 0)))
    }
    case 'NO_YEAR': {
      if (!isValidDate(m.value)) return null
      const monthDay = m.value.slice(5)
      const year = Number(today.slice(0, 4))
      for (let y = year; y <= year + 8; y++) {
        const candidate = `${y}-${monthDay}`
        if (isValidDate(candidate) && candidate >= today) return candidate
      }
      return null
    }
    case 'DAY_ONLY': {
      if (!isValidDate(m.value)) return null
      const day = m.value.slice(8)
      const t = toUtc(today)
      for (let k = 0; k <= 12; k++) {
        const first = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + k, 1))
        const candidate = `${fmt(first).slice(0, 8)}${day}`
        if (isValidDate(candidate) && candidate >= today) return candidate
      }
      return null
    }
    case 'ABSOLUTE':
    case 'OTHER':
      return isValidDate(m.value) ? m.value : null
    default:
      return null
  }
}

function asModelDate(value: unknown): ModelDate | null {
  if (!isObject(value)) return null
  return {
    value: typeof value.value === 'string' ? value.value : '',
    basis: typeof value.basis === 'string' ? value.basis : 'NONE',
    weekday: typeof value.weekday === 'number' ? value.weekday : 0,
    offset: typeof value.offset === 'number' ? value.offset : 0,
  }
}

interface DateExpectation {
  value: string
  basis: string
  basisAny?: string[]
  weekday?: string
  offset?: number
}

function isDateExpectation(value: unknown): value is DateExpectation {
  return isObject(value) && typeof value.basis === 'string' && /^\d{4}-/.test(String(value.value))
}

// ── Bewertung eines Falls ───────────────────────────────────────────────────

interface ScoreEnv {
  shops: Array<{ id: string; name: string; kind: 'STORE' | 'ONLINE' }>
  today: string
  dateFields: ReadonlySet<string>
  endFields: ReadonlySet<string>
  shopEq: ShopMatcher
}

function titleOf(entry: Entry): string {
  return typeof entry.title === 'string' ? entry.title : ''
}

/**
 * Bei Änderungen (`kind` CHANGE) beschreibt `targetTitle` den bestehenden
 * Eintrag; `title` ist dort meist leer. Erwartet der Fall eine Änderung,
 * zählt deshalb `targetTitle` (Rückfall `title`).
 */
function titleFor(entry: Entry, expected: ExpectedEntry): string {
  if (expected.kind === 'CHANGE' || entry.kind === 'CHANGE') {
    const target = typeof entry.targetTitle === 'string' ? entry.targetTitle : ''
    if (target.trim() !== '') return target
  }
  return titleOf(entry)
}

function titleMatches(entry: Entry, expected: ExpectedEntry): boolean {
  const title = norm(titleFor(entry, expected))
  return expected.titleAny.some((part) => title.includes(norm(part)))
}

/** Zuordnung: zuerst über die Reihenfolge, sonst über den Titel (gleiche Art bevorzugt). */
function assignEntries(expected: ExpectedEntry[], actual: Entry[]): (number | null)[] {
  const used = new Set<number>()
  const assigned: (number | null)[] = expected.map(() => null)
  expected.forEach((exp, i) => {
    const entry = actual[i]
    if (entry && titleMatches(entry, exp)) {
      assigned[i] = i
      used.add(i)
    }
  })
  expected.forEach((exp, i) => {
    if (assigned[i] !== null) return
    const candidates = actual
      .map((entry, j) => ({ entry, j }))
      .filter(({ entry, j }) => !used.has(j) && titleMatches(entry, exp))
    const pick = candidates.find(({ entry }) => entry.kind === exp.kind) ?? candidates[0]
    if (pick) {
      assigned[i] = pick.j
      used.add(pick.j)
    }
  })
  return assigned
}

function dateChecks(
  key: string,
  label: string,
  entry: Entry,
  exp: DateExpectation,
  env: ScoreEnv,
): Check[] {
  const alternatives = key.split('|')
  let best: Check[] | null = null
  let bestScore = -1
  for (const field of alternatives) {
    if (!(field in entry)) {
      const gap: Check[] = [
        {
          type: 'date.basis',
          label: `${label} ${field}`,
          ok: false,
          expected: exp.basis,
          got: '(Feld fehlt)',
          gap: true,
        },
      ]
      if (!best) best = gap
      continue
    }
    const m = asModelDate(entry[field])
    const basisOk = !!m && (m.basis === exp.basis || (exp.basisAny ?? []).includes(m.basis))
    const resolved = m ? resolveDate(field, m, env.today, env.endFields) : null
    const where = alternatives.length > 1 ? ` (${field})` : ''
    const got = m
      ? `${m.value || '""'} ${m.basis}${m.weekday ? ` wd=${m.weekday}` : ''}${m.offset ? ` off=${m.offset}` : ''}`
      : show(entry[field])
    const checks: Check[] = [
      {
        type: 'date.basis',
        label: `${label}${where} basis`,
        ok: basisOk,
        expected: [exp.basis, ...(exp.basisAny ?? []).filter((b) => b !== exp.basis)].join('|'),
        got,
      },
      {
        type: 'date.model',
        label: `${label}${where} Datum KI`,
        ok: m?.value === exp.value,
        expected: exp.value,
        got: m?.value || '""',
      },
      {
        type: 'date.code',
        label: `${label}${where} Datum Code`,
        ok: resolved === exp.value,
        expected: exp.value,
        got: resolved ?? '(keins)',
      },
    ]
    // Bei Gleichstand gewinnt das Feld, das das Modell überhaupt gefüllt hat.
    const score = checks.filter((c) => c.ok).length + (m && m.basis !== 'NONE' ? 0.5 : 0)
    if (score > bestScore) {
      best = checks
      bestScore = score
    }
  }
  return best ?? []
}

function timeChecks(
  field: string,
  label: string,
  entry: Entry,
  exp: { value: string; basis: string; basisAny?: string[] },
): Check[] {
  if (!(field in entry)) {
    return [
      { type: 'time.value', label, ok: false, expected: exp.value, got: '(Feld fehlt)', gap: true },
    ]
  }
  const raw = entry[field]
  const value = isObject(raw) && typeof raw.value === 'string' ? raw.value : undefined
  const basis = isObject(raw) && typeof raw.basis === 'string' ? raw.basis : undefined
  return [
    {
      type: 'time.value',
      label: `${label} Zeit`,
      ok: value === exp.value,
      expected: exp.value,
      got: show(value),
    },
    {
      type: 'time.basis',
      label: `${label} basis`,
      ok: basis !== undefined && (basis === exp.basis || (exp.basisAny ?? []).includes(basis)),
      expected: [exp.basis, ...(exp.basisAny ?? []).filter((b) => b !== exp.basis)].join('|'),
      got: show(basis),
    },
  ]
}

/** Die Orte, für die Schritte dieser Aufgabe in der App ein Einkaufsgang würden. */
function errandPlaces(actual: Entry[], task: Entry, env: ScoreEnv): string[] {
  const texts = (value: unknown) => (Array.isArray(value) ? value.map(String) : [])
  const items = actual
    .filter((entry) => entry.kind === 'PURCHASE')
    .map((entry) => ({ sectionId: 's', shops: placeRefs(texts(entry.places), env.shops) }))
  const tasks = [{ entryId: 't', sectionId: 's', steps: texts(task.steps) }]
  return (errandSteps(tasks, items, env.shops).get('t') ?? []).map(({ shop }) => shopRefKey(shop))
}

function containsEszett(value: unknown): boolean {
  if (typeof value === 'string') return value.includes(ESZETT)
  if (Array.isArray(value)) return value.some(containsEszett)
  if (isObject(value)) return Object.values(value).some(containsEszett)
  return false
}

function scoreCase(evalCase: EvalCase, result: CaseResult | undefined, env: ScoreEnv): CaseScore {
  const base = {
    id: evalCase.id,
    focus: evalCase.focus,
    checks: [] as Check[],
    unmatchedEntries: 0,
  }
  if (!result) return { ...base, status: 'MISSING', note: 'nicht gelaufen' }
  if (result.error) {
    const e = result.error
    return {
      ...base,
      status: 'ERROR',
      note: `API-Fehler ${e.status ?? '-'} ${e.type ?? e.name}${e.errorCode ? ` ${e.errorCode}` : ''}`,
    }
  }

  const checks: Check[] = []
  const output = result.output
  const actual: Entry[] =
    isObject(output) && Array.isArray(output.entries) ? output.entries.filter(isObject) : []
  const exp = evalCase.expected

  checks.push({
    type: 'schema',
    label: 'Antwort im Schema',
    ok: result.schemaValid && result.stopReason === 'end_turn',
    expected: 'end_turn, Schema ok',
    got: `${result.stopReason ?? '-'}${result.parseError ? `, ${result.parseError}` : ', Schema ok'}`,
  })

  const countOk = exp.countExact
    ? actual.length === exp.entries.length
    : actual.length >= exp.entries.length &&
      (exp.maxEntries === undefined || actual.length <= exp.maxEntries)
  checks.push({
    type: 'count',
    label: 'Anzahl Einträge',
    ok: countOk,
    expected: exp.countExact
      ? String(exp.entries.length)
      : `${exp.entries.length} bis ${exp.maxEntries ?? '∞'}`,
    got: String(actual.length),
  })

  if (exp.forbiddenTitles?.length) {
    const hit = actual.find((entry) =>
      exp.forbiddenTitles!.some((word) => norm(titleOf(entry)).includes(norm(word))),
    )
    checks.push({
      type: 'forbiddenTitles',
      label: 'Verbotene Titel',
      ok: !hit,
      expected: `keiner mit ${exp.forbiddenTitles.join(', ')}`,
      got: hit ? titleOf(hit) : 'keiner',
    })
  }

  checks.push({
    type: 'eszett',
    label: 'Kein Eszett',
    ok: !containsEszett(actual),
    expected: 'ss',
    got: containsEszett(actual) ? 'Eszett gefunden' : 'ok',
  })

  const assigned = assignEntries(exp.entries, actual)
  let unmatched = 0
  exp.entries.forEach((expEntry, i) => {
    const name = expEntry.titleAny[0] ?? `#${i + 1}`
    const index = assigned[i]
    const entry = index === null || index === undefined ? undefined : actual[index]
    checks.push({
      type: 'title',
      label: `Titel ${name}`,
      ok: !!entry,
      expected: expEntry.titleAny.join(' | '),
      got: entry ? titleFor(entry, expEntry) : '(kein passender Eintrag)',
    })
    if (!entry) {
      unmatched += 1
      return
    }

    checks.push({
      type: 'kind',
      label: `Art ${name}`,
      ok: entry.kind === expEntry.kind,
      expected: expEntry.kind,
      got: show(entry.kind),
    })

    if (expEntry.titleNone?.length) {
      const bad = expEntry.titleNone.filter((word) => norm(titleOf(entry)).includes(norm(word)))
      checks.push({
        type: 'titleNone',
        label: `Titel ohne ${expEntry.titleNone.join(', ')}`,
        ok: bad.length === 0,
        expected: 'keines',
        got: bad.length ? `${titleOf(entry)} (${bad.join(', ')})` : titleOf(entry),
      })
    }

    for (const [key, want] of Object.entries(expEntry.fields)) {
      const label = `${name}: ${key}`
      const firstField = key.split('|')[0]!
      if (env.dateFields.has(firstField) && isDateExpectation(want)) {
        checks.push(...dateChecks(key, label, entry, want, env))
        continue
      }
      if (TIME_FIELDS.has(key) && isObject(want) && typeof want.basis === 'string') {
        checks.push(
          ...timeChecks(
            key,
            label,
            entry,
            want as { value: string; basis: string; basisAny?: string[] },
          ),
        )
        continue
      }
      const { value, gap } = fieldOf(entry, key)
      const type = SHOP_FIELDS.has(key) || PLACE_LIST_FIELDS.has(key) ? 'shop' : key
      checks.push({
        type,
        label,
        ok: !gap && matchValue(key, value, want, env.shopEq),
        expected: show(want),
        got: gap ? '(Feld fehlt im Schema)' : show(value),
        ...(gap ? { gap: true } : {}),
      })
    }

    for (const field of expEntry.mustNotHave ?? []) {
      const { value, gap } = fieldOf(entry, field)
      checks.push({
        type: 'mustNotHave',
        label: `${name}: ${field} leer`,
        ok: !gap && isPlaceholder(value),
        expected: 'Platzhalter',
        got: gap ? '(Feld fehlt im Schema)' : show(value),
        ...(gap ? { gap: true } : {}),
      })
    }

    if (expEntry.stepsNone?.length) {
      const steps = Array.isArray(entry.steps) ? entry.steps.map(String) : []
      const bad = steps.filter((step) =>
        expEntry.stepsNone!.some((w) => norm(step).includes(norm(w))),
      )
      checks.push({
        type: 'steps',
        label: `${name}: steps ohne ${expEntry.stepsNone.join(', ')}`,
        ok: bad.length === 0,
        expected: 'keines',
        got: bad.length ? show(bad) : 'keines',
      })
    }

    if (expEntry.errands) {
      const got = errandPlaces(actual, entry, env)
      const want = placeRefs(expEntry.errands, env.shops).map(shopRefKey)
      checks.push({
        type: 'errands',
        label: `${name}: Einkaufsgang`,
        ok: got.length === want.length && want.every((key) => got.includes(key)),
        expected: expEntry.errands.join(', '),
        got: got.length ? `${got.length} Gang` : 'kein Gang',
      })
    }

    if (expEntry.unsureAny?.length) {
      const unsure = Array.isArray(entry.unsure) ? entry.unsure.map(String) : []
      checks.push({
        type: 'unsure',
        label: `${name}: unsure`,
        ok: expEntry.unsureAny.some((field) => unsure.includes(field)),
        expected: `eines von ${expEntry.unsureAny.join(', ')}`,
        got: show(unsure),
      })
    }
  })

  return { ...base, status: 'SCORED', note: '', checks, unmatchedEntries: unmatched }
}

// ── Selbsttest des Datumsrechners ───────────────────────────────────────────

function selfTest(
  dataset: EvalDataset,
  envOf: (evalCase: EvalCase) => ScoreEnv,
): { ok: number; failures: string[] } {
  let ok = 0
  const failures: string[] = []
  for (const evalCase of dataset.cases) {
    const env = envOf(evalCase)
    for (const entry of evalCase.expected.entries) {
      for (const [key, want] of Object.entries(entry.fields)) {
        const field = key.split('|')[0]!
        if (!env.dateFields.has(field) || !isDateExpectation(want)) continue
        const weekday = want.weekday ? WEEKDAY_CODES.indexOf(want.weekday) + 1 : 0
        const resolved = resolveDate(
          field,
          { value: want.value, basis: want.basis, weekday, offset: want.offset ?? 0 },
          env.today,
          env.endFields,
        )
        const weekdayOk =
          !want.weekday || WEEKDAY_CODES[isoWeekday(want.value) - 1] === want.weekday
        if (resolved === want.value && weekdayOk) ok += 1
        else failures.push(`${evalCase.id} ${key}: erwartet ${want.value}, gerechnet ${resolved}`)
      }
    }
  }
  return { ok, failures }
}

// ── Auswertung und Ausgabe ──────────────────────────────────────────────────

interface Tally {
  ok: number
  total: number
  gaps: number
}

function tally(map: Map<string, Tally>, key: string, check: Check): void {
  const t = map.get(key) ?? { ok: 0, total: 0, gaps: 0 }
  if (check.gap) t.gaps += 1
  else {
    t.total += 1
    if (check.ok) t.ok += 1
  }
  map.set(key, t)
}

const pct = (t: { ok: number; total: number }) =>
  t.total === 0 ? '-' : `${Math.round((100 * t.ok) / t.total)} %`

const ratio = (checks: Check[]) => {
  const counted = checks.filter((c) => !c.gap)
  return `${counted.filter((c) => c.ok).length}/${counted.length}`
}

const CORE_TYPES = new Set(['schema', 'count', 'kind', 'title'])

function mdCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\n/g, ' ')
}

function resolveInputPath(arg: string | undefined): string {
  if (!arg) {
    const newest = newestRunFile()
    if (!newest) throw new Error('Keine Ergebnisdatei in results/ gefunden.')
    return newest
  }
  if (isAbsolute(arg)) return arg
  // pnpm startet im Paketordner; INIT_CWD ist der Ordner, in dem aufgerufen wurde.
  const base = process.env.INIT_CWD ?? process.cwd()
  const candidate = resolve(base, arg)
  return existsSync(candidate) ? candidate : resolve(process.cwd(), arg)
}

function main(): void {
  const args = process.argv.slice(2).filter((arg) => arg !== '--')
  const inputPath = resolveInputPath(args[0])
  const run = JSON.parse(readFileSync(inputPath, 'utf8')) as RunFile
  if (run.kind !== 'dictation-eval-run') throw new Error(`Keine Ergebnisdatei: ${inputPath}`)

  const dataset = loadDataset()
  const conventions = dataset.conventions as { dateFields?: string[]; endFields?: string[] }
  const dateFields = new Set(conventions.dateFields ?? [])
  const endFields = new Set(conventions.endFields ?? [])
  const envOf = (evalCase: EvalCase): ScoreEnv => {
    const context = contextOf(dataset, evalCase)
    return {
      shops: context.shops.map((name) => ({
        id: name,
        name,
        kind: context.onlineShops?.includes(name) ? 'ONLINE' : 'STORE',
      })),
      today: context.today,
      dateFields,
      endFields,
      shopEq: makeShopMatcher(context.shops),
    }
  }

  const self = selfTest(dataset, envOf)
  const byId = new Map(run.cases.map((c) => [c.id, c]))
  const ranIds = new Set(run.cases.map((c) => c.id))
  const scores = dataset.cases.map((c) => scoreCase(c, byId.get(c.id), envOf(c)))
  const scored = scores.filter((s) => s.status === 'SCORED')

  const byType = new Map<string, Tally>()
  const byFocus = new Map<string, Tally>()
  for (const s of scored) {
    for (const check of s.checks) {
      tally(byType, check.type, check)
      for (const focus of s.focus) tally(byFocus, focus, check)
    }
  }
  const allChecks = scored.flatMap((s) => s.checks)
  const perfect = scored.filter((s) => s.checks.every((c) => c.ok || c.gap)).length
  const gaps = allChecks.filter((c) => c.gap)

  // Die Beispiele aus dem Entwurf (focus «beispiel») getrennt von den übrigen
  // Fällen, damit Ähnlichkeit mit der Anleitung das Gesamtbild nicht schönt.
  const isChangeCase = (s: CaseScore) => s.focus.some((focus) => focus.startsWith('aenderung'))
  const groups = [
    { name: 'Beispiele aus dem Entwurf', pick: (s: CaseScore) => s.focus.includes('beispiel') },
    { name: 'Übrige Fälle', pick: (s: CaseScore) => !s.focus.includes('beispiel') },
    // Änderungen an Bestehendem (d31 bis d44), zusätzlich als eigene Zeile.
    { name: 'Änderungen', pick: isChangeCase },
    { name: 'Unteraufgaben', pick: (s: CaseScore) => s.focus.includes('punkte') },
    { name: 'Abläufe', pick: (s: CaseScore) => s.focus.includes('ablauf') },
  ].map(({ name, pick }) => {
    const group = scored.filter(pick)
    const checks = group.flatMap((s) => s.checks).filter((c) => !c.gap)
    return {
      name,
      ids: group.map((s) => s.id),
      perfect: group.filter((s) => s.checks.every((c) => c.ok || c.gap)).length,
      cases: group.length,
      ok: checks.filter((c) => c.ok).length,
      total: checks.length,
    }
  })
  const idRange = (ids: string[]) =>
    ids.length === 0 ? '-' : `${ids[0]!.slice(0, 3)} bis ${ids.at(-1)!.slice(0, 3)}`
  const groupLine = (g: (typeof groups)[number]) =>
    `${g.name} (${idRange(g.ids)}): Fälle ganz richtig ${g.perfect}/${g.cases}, Prüfungen gesamt ${g.ok}/${g.total} (${pct(g)})`

  const withUsage = run.cases.filter((c) => c.usage)
  const thinking = withUsage.map((c) => c.usage!.thinking_tokens ?? 0)
  const thinkingLine = `Denken (thinking_tokens, in der Ausgabe enthalten): Ø ${Math.round(average(thinking))}, max ${thinking.length ? Math.max(...thinking) : 0}, Antworten mit Denken ${thinking.filter((t) => t > 0).length}`

  // Konsole
  const lines: string[] = []
  const say = (line = '') => lines.push(line)
  say(`Ergebnisdatei: ${inputPath}`)
  say(`Modell: ${run.model}, Fälle im Lauf: ${run.cases.length}, bewertet: ${scored.length}`)
  say(
    `Datumsrechner-Selbsttest: ${self.ok}/${self.ok + self.failures.length} ok${self.failures.length ? `\n  ${self.failures.join('\n  ')}` : ''}`,
  )
  say('')
  say(
    `${'Fall'.padEnd(34)} ${'Schema'.padEnd(6)} ${'Anzahl'.padEnd(9)} ${'Arten'.padEnd(6)} ${'Titel'.padEnd(6)} ${'Felder'.padEnd(7)} Gesamt`,
  )
  for (const s of scores) {
    if (s.status !== 'SCORED') {
      if (s.status === 'ERROR' || ranIds.has(s.id)) say(`${s.id.padEnd(34)} ${s.note}`)
      continue
    }
    const of = (pred: (c: Check) => boolean) => s.checks.filter(pred)
    const count = of((c) => c.type === 'count')[0]!
    const schema = of((c) => c.type === 'schema')[0]!
    say(
      [
        s.id.padEnd(34),
        (schema.ok ? 'ok' : 'NEIN').padEnd(6),
        `${count.ok ? 'ok' : 'NEIN'} ${count.got}/${count.expected}`.padEnd(9),
        ratio(of((c) => c.type === 'kind')).padEnd(6),
        ratio(of((c) => c.type === 'title')).padEnd(6),
        ratio(of((c) => !CORE_TYPES.has(c.type))).padEnd(7),
        ratio(s.checks),
      ].join(' '),
    )
    for (const c of s.checks.filter((c) => !c.ok)) {
      say(`    ${c.gap ? 'LÜCKE' : 'FALSCH'} ${c.label}: erwartet ${c.expected}, erhalten ${c.got}`)
    }
  }
  say('')
  say(`Fälle ganz richtig: ${perfect}/${scored.length}`)
  say(
    `Prüfungen gesamt: ${allChecks.filter((c) => c.ok && !c.gap).length}/${allChecks.filter((c) => !c.gap).length} (${pct({ ok: allChecks.filter((c) => c.ok && !c.gap).length, total: allChecks.filter((c) => !c.gap).length })}), Schemalücken: ${gaps.length}`,
  )
  for (const g of groups) say(`  ${groupLine(g)}`)
  say(thinkingLine)
  say('')
  say('Genauigkeit pro Prüfart:')
  for (const [type, t] of [...byType].sort(([a], [b]) => a.localeCompare(b))) {
    say(
      `  ${type.padEnd(18)} ${`${t.ok}/${t.total}`.padStart(7)}  ${pct(t).padStart(5)}${t.gaps ? `  (Lücken ${t.gaps})` : ''}`,
    )
  }
  say('')
  say('Genauigkeit pro Schwerpunkt (focus):')
  for (const [focus, t] of [...byFocus].sort(
    (a, b) => a[1].ok / (a[1].total || 1) - b[1].ok / (b[1].total || 1),
  )) {
    say(`  ${focus.padEnd(34)} ${`${t.ok}/${t.total}`.padStart(7)}  ${pct(t).padStart(5)}`)
  }
  console.log(lines.join('\n'))

  // Markdown
  const latencies = withUsage.map((c) => c.latencyMs)
  const md: string[] = []
  md.push(`# Messreihe Diktat: Bewertung`)
  md.push('')
  md.push(`- Ergebnisdatei: \`${basename(inputPath)}\``)
  md.push(
    `- Modell: \`${run.model}\`, gestartet ${run.startedAt}, beendet ${run.finishedAt ?? '-'}`,
  )
  if (run.abortedReason) md.push(`- **Abgebrochen:** ${run.abortedReason}`)
  md.push(
    `- Fälle im Lauf: ${run.cases.length}, bewertet: ${scored.length}, API-Fehler: ${scores.filter((s) => s.status === 'ERROR').length}`,
  )
  md.push(`- Kosten gesamt: $${run.totalCostUsd.toFixed(4)}`)
  md.push(
    `- Wartezeit: Ø ${Math.round(average(latencies))} ms, Median ${Math.round(median(latencies))} ms, max ${latencies.length ? Math.max(...latencies) : 0} ms`,
  )
  md.push(
    `- Tokens: Eingabe Ø ${Math.round(average(withUsage.map((c) => c.usage!.input_tokens)))}, Ausgabe Ø ${Math.round(average(withUsage.map((c) => c.usage!.output_tokens)))}`,
  )
  md.push(`- Antworten mit thinking-Block: ${run.cases.filter((c) => c.thinkingPresent).length}`)
  md.push(`- ${thinkingLine}`)
  md.push(`- Datumsrechner-Selbsttest: ${self.ok}/${self.ok + self.failures.length}`)
  md.push(`- Fälle ganz richtig: ${perfect}/${scored.length}`)
  md.push(
    `- Prüfungen gesamt: ${allChecks.filter((c) => c.ok && !c.gap).length}/${allChecks.filter((c) => !c.gap).length}; Schemalücken (nicht gezählt): ${gaps.length}`,
  )
  for (const g of groups) md.push(`  - ${groupLine(g)}`)
  md.push('')
  md.push(
    'Feldprüfungen zählen nur für Einträge, die über den Titel gefunden wurden; ein fehlender Eintrag zählt bei «title» (und meist bei «count»).',
  )
  md.push('')
  md.push('## Übersicht')
  md.push('')
  md.push('| Fall | Schema | Anzahl | Arten | Titel | Felder | Gesamt |')
  md.push('| --- | --- | --- | --- | --- | --- | --- |')
  for (const s of scores) {
    if (s.status !== 'SCORED') {
      if (s.status === 'ERROR' || ranIds.has(s.id))
        md.push(`| ${s.id} | ${mdCell(s.note)} | | | | | |`)
      continue
    }
    const of = (pred: (c: Check) => boolean) => s.checks.filter(pred)
    const count = of((c) => c.type === 'count')[0]!
    const schema = of((c) => c.type === 'schema')[0]!
    md.push(
      `| ${s.id} | ${schema.ok ? 'ok' : 'nein'} | ${count.ok ? 'ok' : 'nein'} (${count.got}/${count.expected}) | ${ratio(of((c) => c.type === 'kind'))} | ${ratio(of((c) => c.type === 'title'))} | ${ratio(of((c) => !CORE_TYPES.has(c.type)))} | ${ratio(s.checks)} |`,
    )
  }
  md.push('')
  md.push('## Genauigkeit pro Prüfart')
  md.push('')
  md.push('| Prüfart | richtig | Anteil | Lücken |')
  md.push('| --- | --- | --- | --- |')
  for (const [type, t] of [...byType].sort(([a], [b]) => a.localeCompare(b))) {
    md.push(`| ${type} | ${t.ok}/${t.total} | ${pct(t)} | ${t.gaps || ''} |`)
  }
  md.push('')
  md.push('## Genauigkeit pro Schwerpunkt')
  md.push('')
  md.push('| Schwerpunkt | richtig | Anteil |')
  md.push('| --- | --- | --- |')
  for (const [focus, t] of [...byFocus].sort(([a], [b]) => a.localeCompare(b))) {
    md.push(`| ${mdCell(focus)} | ${t.ok}/${t.total} | ${pct(t)} |`)
  }
  md.push('')
  md.push('## Fälle im Einzelnen')
  for (const s of scores) {
    if (s.status === 'MISSING' && !ranIds.has(s.id)) continue
    md.push('')
    md.push(`### ${s.id}`)
    md.push('')
    if (s.status !== 'SCORED') {
      md.push(s.note)
      continue
    }
    md.push(`Schwerpunkte: ${s.focus.join(', ')}`)
    md.push('')
    md.push('| Prüfung | ok | erwartet | erhalten |')
    md.push('| --- | --- | --- | --- |')
    for (const c of s.checks) {
      md.push(
        `| ${mdCell(c.label)} | ${c.gap ? 'Lücke' : c.ok ? 'ok' : '**nein**'} | ${mdCell(c.expected)} | ${mdCell(c.got)} |`,
      )
    }
  }
  md.push('')

  const stem = basename(inputPath, '.json').replace(/^run-/, '')
  const mdPath = join(dirname(inputPath), `score-${stem}.md`)
  writeFileSync(mdPath, md.join('\n'), 'utf8')
  console.log('')
  console.log(`Bericht: ${mdPath}`)
}

main()
