import type { ShipmentDirection, ShipmentOutKind } from '../constants.js'
import type { PlainDate } from '../time/timezone.js'
import { normalizeWord } from '../text/fold.js'
import { addPlainDays, plainDateOf, plainWeekday } from './plain-date.js'

/**
 * Die Kurzschrift der Schnellerfassung.
 *
 * «Milch 2l @coop bis fr» oder «abholen @post bis 12.12.» — eine Zeile, die
 * man mit dem Daumen tippt, ohne ein Formular. Rein und ohne Uhr: `today`
 * kommt von aussen, damit die Vorschau im Browser dasselbe erkennt wie der
 * Test.
 */

const WEEKDAY_WORDS: ReadonlyArray<readonly [number, readonly string[]]> = [
  [1, ['mo', 'mon', 'montag']],
  [2, ['di', 'die', 'dienstag']],
  [3, ['mi', 'mit', 'mittwoch']],
  [4, ['do', 'don', 'donnerstag']],
  [5, ['fr', 'fre', 'freitag']],
  [6, ['sa', 'sam', 'samstag']],
  [7, ['so', 'son', 'sonntag']],
]

export interface DateWordMatch {
  date: PlainDate
  consumed: number
}

/**
 * Erkennt ein Datumswort an der Stelle `index`.
 *
 * Ein Wochentag meint den nächsten solchen Tag **ab heute** (am Dienstag ist
 * «di» heute). Ein Datum ohne Jahr meint sein nächstes Vorkommen ab heute.
 * Ungültige Daten («31.02.») sind kein Datum und bleiben Text.
 */
export function parseDateWord(
  tokens: readonly string[],
  index: number,
  today: PlainDate,
): DateWordMatch | null {
  const raw = tokens[index]
  if (raw === undefined) return null
  const word = normalizeWord(raw)
  if (word === '') return null

  if (word === 'heute') return { date: today, consumed: 1 }
  if (word === 'morgen') return { date: addPlainDays(today, 1), consumed: 1 }
  if (word === 'uebermorgen') return { date: addPlainDays(today, 2), consumed: 1 }

  for (const [weekday, words] of WEEKDAY_WORDS) {
    if (words.includes(word)) {
      const ahead = (weekday - plainWeekday(today) + 7) % 7
      return { date: addPlainDays(today, ahead), consumed: 1 }
    }
  }

  const withYear = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/.exec(word)
  if (withYear) {
    const yearText = withYear[3]!
    const year = yearText.length === 2 ? 2000 + Number(yearText) : Number(yearText)
    const date = plainDateOf(year, Number(withYear[2]), Number(withYear[1]))
    return date ? { date, consumed: 1 } : null
  }

  const withoutYear = /^(\d{1,2})\.(\d{1,2})\.?$/.exec(word)
  if (withoutYear) {
    const day = Number(withoutYear[1])
    const month = Number(withoutYear[2])
    const startYear = Number(today.slice(0, 4))
    // Das nächste Vorkommen ab heute — für den 29.02. notfalls ein paar Jahre weiter.
    for (let year = startYear; year <= startYear + 8; year += 1) {
      const date = plainDateOf(year, month, day)
      if (date && date >= today) return { date, consumed: 1 }
    }
    return null
  }

  return null
}

// ── Artikel ──────────────────────────────────────────────────────────────────

const UNIT_WORDS = [
  'x',
  'stk',
  'stück',
  'st',
  'l',
  'dl',
  'cl',
  'ml',
  'kg',
  'g',
  'pkg',
  'pack',
  'dose',
  'dosen',
  'fl',
  'flasche',
  'flaschen',
] as const

const QUANTITY_PATTERN = new RegExp(`^\\d+([.,]\\d+)?(${UNIT_WORDS.join('|')})?$`, 'i')
const NUMBER_PATTERN = /^\d+([.,]\d+)?$/

function isUnitWord(word: string): boolean {
  return (UNIT_WORDS as readonly string[]).includes(word.toLowerCase())
}

/** Ein `@`-Wort ohne das `@` und ohne Satzzeichen am Ende — oder `null`. */
function atQuery(token: string): string | null {
  if (!token.startsWith('@')) return null
  const query = token.slice(1).replace(/[,;.]+$/, '')
  return query.length > 0 ? query : null
}

export interface ParsedItemShorthand {
  /** Leer → `errors` enthält «Der Name fehlt.». */
  name: string
  quantity: string | null
  /** Aus den `@`-Wörtern, in Reihenfolge (das erste ist der Hauptladen). */
  shopQueries: string[]
  neededBy: PlainDate | null
  errors: string[]
}

/**
 * «Milch 2l @coop bis fr».
 *
 * Ein Datum zählt bei Artikeln nur mit «bis» — «Milch 1.5» ist eine Menge und
 * nicht der 1. Mai.
 */
export function parseItemShorthand(text: string, today: PlainDate): ParsedItemShorthand {
  const tokens = text.trim().split(/\s+/).filter(Boolean)
  const nameParts: string[] = []
  const shopQueries: string[] = []
  let quantity: string | null = null
  let neededBy: PlainDate | null = null

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!
    const query = atQuery(token)
    if (query) {
      shopQueries.push(query)
      continue
    }
    if (normalizeWord(token) === 'bis') {
      const match = parseDateWord(tokens, i + 1, today)
      if (match) {
        neededBy = match.date
        i += match.consumed
        continue
      }
    }
    if (quantity === null) {
      // Zuerst «2 l» als Paar — sonst nähme das Muster die blosse «2», und
      // das «l» landete im Namen.
      const next = tokens[i + 1]
      if (NUMBER_PATTERN.test(token) && next !== undefined && isUnitWord(next)) {
        quantity = `${token} ${next}`
        i += 1
        continue
      }
      if (QUANTITY_PATTERN.test(token)) {
        quantity = token
        continue
      }
    }
    nameParts.push(token)
  }

  const name = nameParts.join(' ')
  const errors: string[] = []
  if (name.length === 0) errors.push('Der Name fehlt.')
  else if (name.length > 200) errors.push('Der Name darf höchstens 200 Zeichen haben.')

  return { name, quantity, shopQueries, neededBy, errors }
}

// ── Sendungen ────────────────────────────────────────────────────────────────

export type ShipmentShorthandKind = 'EXPECTED' | 'READY' | 'RETURN' | 'SEND'

export interface ParsedShipmentShorthand {
  kind: ShipmentShorthandKind
  direction: ShipmentDirection
  outKind: ShipmentOutKind | null
  /** Resttext, darf leer sein (dann `defaultShipmentTitle`). */
  title: string
  /** Händler (`shop_id`). */
  merchantQuery: string | null
  /** Abhol- bzw. Abgabeort (`pickup_shop_id`). */
  placeQuery: string | null
  /** EXPECTED → expectedOn, READY → pickupUntil, RETURN/SEND → sendBy. */
  date: PlainDate | null
  tracking: string | null
  replaceNeeded: boolean
}

const READY_WORDS = ['abholen', 'abholschein']
const RETURN_WORDS = ['retour', 'retoure', 'ruecksendung', 'zurueck']
const SEND_WORDS = ['schicken', 'verschicken', 'senden', 'versenden']

function isTracking(token: string): boolean {
  if (/^https?:\/\//i.test(token)) return true
  // «12.12.2026» hat zehn Zeichen und acht Ziffern — ist aber ein Datum und
  // keine Sendungsnummer. Sonst ginge das Datum am Ende verloren.
  if (/^\d{1,2}\.\d{1,2}\.(\d{2}|\d{4})?$/.test(token)) return false
  return /^[A-Z0-9.-]{10,}$/.test(token) && (token.match(/\d/g)?.length ?? 0) >= 6
}

/**
 * «Paket @digitec do», «abholen @post bis 12.12.», «retour zalando bis 15.12. ersatz».
 *
 * Ein Datumswort ohne «bis» zählt nur **am Ende** — sonst würde «so» in
 * «Paket so gross» zum Sonntag.
 */
export function parseShipmentShorthand(text: string, today: PlainDate): ParsedShipmentShorthand {
  const tokens = text.trim().split(/\s+/).filter(Boolean)

  let kind: ShipmentShorthandKind = 'EXPECTED'
  let start = 0
  const first = tokens[0] !== undefined ? normalizeWord(tokens[0]) : ''
  const second = tokens[1] !== undefined ? normalizeWord(tokens[1]) : ''
  if (READY_WORDS.includes(first)) {
    kind = 'READY'
    start = 1
  } else if (first === 'liegt' && second === 'bereit') {
    kind = 'READY'
    start = 2
  } else if (RETURN_WORDS.includes(first)) {
    kind = 'RETURN'
    start = 1
  } else if (SEND_WORDS.includes(first)) {
    kind = 'SEND'
    start = 1
  }

  const atQueries: string[] = []
  const words: string[] = []
  let date: PlainDate | null = null
  let tracking: string | null = null
  let replaceNeeded = false

  for (let i = start; i < tokens.length; i += 1) {
    const token = tokens[i]!
    const query = atQuery(token)
    if (query) {
      atQueries.push(query)
      continue
    }
    const word = normalizeWord(token)
    if (word === 'bis') {
      const match = parseDateWord(tokens, i + 1, today)
      if (match) {
        date = match.date
        i += match.consumed
        continue
      }
    }
    if (tracking === null && isTracking(token)) {
      tracking = token
      continue
    }
    if (kind === 'RETURN' && word === 'ersatz') {
      replaceNeeded = true
      continue
    }
    words.push(token)
  }

  // Ein Datumswort ohne «bis»: nur als letztes freies Wort.
  if (date === null && words.length > 0) {
    const match = parseDateWord(words, words.length - 1, today)
    if (match) {
      date = match.date
      words.pop()
    }
  }

  let merchantQuery: string | null = null
  let placeQuery: string | null = null
  if (kind === 'EXPECTED') {
    merchantQuery = atQueries[0] ?? null
  } else if (kind === 'READY') {
    placeQuery = atQueries[0] ?? null
    merchantQuery = atQueries[1] ?? null
  } else {
    placeQuery = atQueries[0] ?? null
  }

  // Rücksendung: das erste freie Wort ist der Händler («retour zalando»). Es
  // bleibt im Titel, ausser es ist der ganze Titel — dann baut der Dienst
  // «Rücksendung Zalando» daraus.
  let titleWords = words
  if (kind === 'RETURN' && words.length > 0) {
    merchantQuery = words[0]!
    if (words.length === 1) titleWords = []
  }
  if (titleWords.length === 1 && normalizeWord(titleWords[0]!) === 'paket') titleWords = []

  const direction: ShipmentDirection = kind === 'RETURN' || kind === 'SEND' ? 'OUT' : 'IN'
  const outKind: ShipmentOutKind | null =
    kind === 'RETURN' ? 'RETURN' : kind === 'SEND' ? 'SEND' : null

  return {
    kind,
    direction,
    outKind,
    title: titleWords.join(' '),
    merchantQuery,
    placeQuery,
    date,
    tracking,
    replaceNeeded,
  }
}

// ── Läden ────────────────────────────────────────────────────────────────────

function normalizeShopName(name: string): string {
  return normalizeWord(name.trim().replace(/^@/, '')).replace(/\s+/g, ' ')
}

/** Wie sich ein `@`-Wort auflöst: ein Laden, ein neuer Laden oder mehrdeutig. */
export type ShopQueryResolution =
  { kind: 'MATCH'; shopId: string } | { kind: 'NEW' } | { kind: 'AMBIGUOUS'; shopIds: string[] }

/**
 * Löst ein `@`-Wort gegen die Läden auf.
 *
 * Exakt (ohne Gross/Klein, «ä» = «ae») vor eindeutigem Präfix. Kein Treffer
 * heisst «neuer Laden» (die Schnellerfassung legt ihn an), zwei Präfix-
 * Treffer heissen «nicht eindeutig» (das Wort fällt weg).
 */
export function resolveShopQuery(
  query: string,
  shops: ReadonlyArray<{ id: string; name: string }>,
): ShopQueryResolution {
  const q = normalizeShopName(query)
  if (q === '') return { kind: 'NEW' }
  const exact = shops.find((shop) => normalizeShopName(shop.name) === q)
  if (exact) return { kind: 'MATCH', shopId: exact.id }
  const prefix = shops.filter((shop) => normalizeShopName(shop.name).startsWith(q))
  if (prefix.length === 1) return { kind: 'MATCH', shopId: prefix[0]!.id }
  if (prefix.length > 1) return { kind: 'AMBIGUOUS', shopIds: prefix.map((shop) => shop.id) }
  return { kind: 'NEW' }
}

/** Exakt (ohne Gross/Klein, Umlaute ä=ae usw.) > eindeutiger Präfix > null. */
export function matchShop(
  query: string,
  shops: ReadonlyArray<{ id: string; name: string }>,
): string | null {
  const resolved = resolveShopQuery(query, shops)
  return resolved.kind === 'MATCH' ? resolved.shopId : null
}

/** Der Name eines aus der Kurzschrift neu angelegten Ladens: «coop» → «Coop». */
export function shopNameFromQuery(query: string): string {
  const trimmed = query.trim().replace(/^@/, '')
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
}
