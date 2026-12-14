import type {
  DictationFlag,
  DictationFlagField,
  DictationHint,
  DictationShopRef,
} from '../contracts/dictation.js'
import { resolveShopQuery, shopNameFromQuery } from '../procurement/shop-query.js'
import { replaceEszett } from '../text/fold.js'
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

/** Der Ladenbezug eines gesagten Namens (Regel 9); leer → `null`. */
export function shopRef(
  name: string,
  shops: ReadonlyArray<{ id: string; name: string }>,
): DictationShopRef | null {
  const query = replaceEszett(name).trim()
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
  return newShop === '' ? null : { kind: 'NEW', newShop }
}
