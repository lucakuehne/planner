import type {
  DictationFlag,
  DictationFlagField,
  DictationHint,
  DictationShopRef,
} from '../contracts/dictation.js'
import { resolveShopQuery, shopNameFromQuery } from '../procurement/shop-query.js'
import { foldGerman, replaceEszett } from '../text/fold.js'
import type { PlainDate } from '../time/timezone.js'
import { resolveModelDate, type DictationDateRole, type DictationMark } from './dates.js'
import { addFlags, clipText } from './flags.js'
import type {
  DictationDateField,
  DictationModelEntry,
  DictationUnsureField,
} from './model-entry.js'

/**
 * Sammelt beim Bau einer Karte aus dem Modelleintrag die Marken und merkt
 * sich, in welches Entwurfsfeld ein Modellfeld ging. Gemeinsam für neue
 * Einträge (`draft-from-model.ts`) und Änderungen (`change.ts`).
 */

const END_FIELDS: ReadonlySet<DictationDateField> = new Set([
  'dueDate',
  'endDate',
  'neededBy',
  'pickupUntil',
  'sendBy',
])

export function roleOf(field: DictationDateField | DictationFlagField): DictationDateRole {
  return END_FIELDS.has(field as DictationDateField) ? 'end' : 'start'
}

/** Ein aufgelöstes Datum samt Herkunft. */
export interface Picked {
  date: PlainDate | null
  marks: DictationMark[]
  source: DictationDateField
}

/** Grundlagen, deren nächstes Vorkommen bei einem Ende ab dem Beginn zählt. */
const RELATIVE_TO_START: ReadonlySet<string> = new Set(['NO_YEAR', 'DAY_ONLY'])

/** Sammelt Marken und merkt sich, in welches Entwurfsfeld ein Modellfeld ging. */
export class Collector {
  flags: DictationFlag[] = []
  hints: DictationHint[] = []
  readonly placed = new Map<DictationUnsureField, DictationFlagField[]>()

  constructor(
    readonly entry: DictationModelEntry,
    readonly today: PlainDate,
  ) {}

  mark(fields: readonly DictationFlagField[], marks: readonly DictationMark[]): void {
    this.flags = addFlags(this.flags, fields, marks)
  }

  place(source: DictationUnsureField, fields: readonly DictationFlagField[]): void {
    const known = this.placed.get(source) ?? []
    this.placed.set(source, [...known, ...fields.filter((f) => !known.includes(f))])
  }

  /**
   * Das erste Quellfeld mit einem Datum, aufgelöst mit der Rolle des
   * Zielfelds. Liefert keines ein Datum, die Marken des ersten genannten
   * (etwa «dieses Datum gibt es nicht»); ist gar keines genannt, `null`.
   */
  pick(
    role: DictationDateRole,
    sources: readonly DictationDateField[],
    options: { after?: PlainDate | null } = {},
  ): Picked | null {
    let failed: Picked | null = null
    for (const source of sources) {
      const input = this.entry[source]
      if (input.basis === 'NONE') continue
      // Ende eines Zeitraums ohne Jahr bzw. Monat: nächstes Vorkommen ab dem Beginn.
      const after = options.after ?? null
      const reference =
        after !== null && after > this.today && RELATIVE_TO_START.has(input.basis)
          ? after
          : this.today
      const resolved = resolveModelDate(input, role, reference)
      if (resolved.date !== null) return { ...resolved, source }
      failed ??= { ...resolved, source }
    }
    return failed
  }

  /** Setzt ein Datum ans Zielfeld: Marken dorthin, Herkunft merken. */
  land(picked: Picked | null, fields: readonly DictationFlagField[]): PlainDate | null {
    if (picked === null) return null
    this.mark(fields, picked.marks)
    this.place(picked.source, fields)
    return picked.date
  }

  /** Kürzt einen Text auf das Ziel; gekürzt → gelb «zu lang, gekürzt». */
  text(value: string, max: number, field: DictationFlagField): string | null {
    const cleaned = replaceEszett(value).trim()
    if (cleaned === '') return null
    const { text, clipped } = clipText(cleaned, max)
    if (clipped) this.mark([field], [{ level: 'UNSURE', code: 'TOO_LONG', detail: null }])
    return text
  }

  title(max: number): string {
    return this.text(this.entry.title, max, 'title') ?? ''
  }
}

const SHOP_NAME_MAX = 100

/** «Digitec (online)»: so markiert die KI einen Online-Ort (Paket D1). */
const ONLINE_MARK = /\s*\(\s*online\s*\)\s*$/i

/** Ein gesagter Ortsname ohne die Markierung «(online)» und ob sie dastand. */
export function placeText(name: string): { name: string; online: boolean } {
  const cleaned = replaceEszett(name).trim()
  const online = ONLINE_MARK.test(cleaned)
  return { name: online ? cleaned.replace(ONLINE_MARK, '').trim() : cleaned, online }
}

/**
 * Der Ortsbezug eines gesagten Namens (Regel 9); leer → `null`. Ein neuer Ort
 * mit «(online)» wird als Online-Ort angelegt; ein bekannter Ort behält seine Art.
 */
export function shopRef(
  name: string,
  shops: ReadonlyArray<{ id: string; name: string }>,
): DictationShopRef | null {
  const { name: query, online } = placeText(name)
  if (query === '') return null
  const resolved = resolveShopQuery(query, shops)
  if (resolved.kind === 'MATCH') return { kind: 'MATCH', shopId: resolved.shopId }
  if (resolved.kind === 'AMBIGUOUS') {
    return {
      kind: 'AMBIGUOUS',
      query: clipText(query, SHOP_NAME_MAX).text,
      shopIds: resolved.shopIds.slice(0, 20),
    }
  }
  const newShop = clipText(shopNameFromQuery(query), SHOP_NAME_MAX).text.trim()
  if (newShop === '') return null
  return online ? { kind: 'NEW', newShop, online: true } : { kind: 'NEW', newShop }
}

/** Schlüssel für doppelte Orte: gleiche Id bzw. gleicher Name (ohne Gross/Klein, ä = ae). */
export function shopRefKey(ref: DictationShopRef): string {
  if (ref.kind === 'MATCH') return `id:${ref.shopId}`
  if (ref.kind === 'NEW') return `neu:${foldGerman(ref.newShop.trim())}`
  return `?:${foldGerman(ref.query.trim())}`
}

/** Mehrere gesagte Orte → Bezüge, ohne Doppel, höchstens `max`. */
export function placeRefs(
  names: readonly string[],
  shops: ReadonlyArray<{ id: string; name: string }>,
  max = 20,
): DictationShopRef[] {
  const out: DictationShopRef[] = []
  const seen = new Set<string>()
  for (const name of names) {
    const ref = shopRef(name, shops)
    if (ref === null) continue
    const key = shopRefKey(ref)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(ref)
    if (out.length >= max) break
  }
  return out
}

/**
 * Der Ort, dessen Name genau dem Text entspricht (Gross/Klein, Rand und
 * «ä» = «ae» egal) — für Termine: nur ein genauer Name verknüpft (Entwurf
 * Orte, 10.2), ein Präfix nicht.
 */
export function exactPlace<T extends { id: string; name: string }>(
  text: string | null,
  shops: readonly T[],
): T | null {
  if (text === null) return null
  const key = (value: string) => foldGerman(value.trim()).replace(/\s+/g, ' ')
  const wanted = key(placeText(text).name)
  if (wanted === '') return null
  return shops.find((shop) => key(shop.name) === wanted) ?? null
}
