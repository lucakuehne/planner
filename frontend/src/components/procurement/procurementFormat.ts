import {
  CLOSED_STATUS_CATEGORIES,
  addLocalDays,
  isoWeekdayOf,
  localDateOf,
  startOfLocalDay,
  type IsoWeekday,
  type ItemShopDto,
  type ItemState,
  type PlainDate,
  type ProcurementItemDto,
  type ShipmentDto,
  type ShipmentEntryKind,
  type ShipmentState,
  type ShopKind,
} from '@planner/shared'
import { formatDayMonth, formatWeekday } from '@/composables/useFormat'

/**
 * Kleine, reine Helfer des Besorgen-Bereichs: Preise, Kalendertage, Marken.
 *
 * Ausgelagert, damit Liste, Dialoge und Ladenmodus dieselben Wörter und
 * dieselbe Rechnung benutzen — und damit sie ohne Browser prüfbar sind.
 */

// ── Preise ───────────────────────────────────────────────────────────────────

/**
 * «12.90», «12,90», «12» oder «12.9» → Rappen. Leer = `null` (kein Preis).
 * `undefined` = unlesbar; das Feld zeigt dann einen Fehler, statt still
 * einen falschen Preis zu speichern.
 */
export function parsePriceRappen(text: string): number | null | undefined {
  const trimmed = text
    .trim()
    .replace(/^CHF\s*/i, '')
    .replace(/['’\s]/g, '')
  if (trimmed === '') return null
  const match = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(trimmed)
  if (!match) return undefined
  const francs = Number(match[1])
  const cents = Number((match[2] ?? '0').padEnd(2, '0'))
  return francs * 100 + cents
}

/** Rappen → Eingabefeld («12.90»). */
export function rappenToInput(rappen: number | null): string {
  if (rappen === null) return ''
  return `${Math.floor(rappen / 100)}.${String(rappen % 100).padStart(2, '0')}`
}

/** Rappen → Anzeige («CHF 12.90»). */
export function formatRappen(rappen: number): string {
  return `CHF ${rappenToInput(rappen)}`
}

/**
 * Der günstigste Laden — nur, wenn es etwas zu vergleichen gibt (mindestens
 * zwei Läden mit Preis). Bei Gleichstand der erste in der Reihenfolge.
 */
export function cheapestIndex(prices: ReadonlyArray<number | null>): number | null {
  const priced = prices
    .map((price, index) => ({ price, index }))
    .filter((entry): entry is { price: number; index: number } => entry.price !== null)
  if (priced.length < 2) return null
  return priced.reduce((best, entry) => (entry.price < best.price ? entry : best)).index
}

export function isHttpLink(url: string): boolean {
  return /^https?:\/\/\S+$/i.test(url.trim())
}

// ── Kalendertage ─────────────────────────────────────────────────────────────

export function todayPlain(): PlainDate {
  return localDateOf(new Date())
}

export function addPlainDays(date: PlainDate, days: number): PlainDate {
  return localDateOf(addLocalDays(startOfLocalDay(date), days))
}

export function weekdayOfPlain(date: PlainDate): IsoWeekday {
  return isoWeekdayOf(date) as IsoWeekday
}

/** «Fr 04. Dez.» */
export function formatPlainDate(date: PlainDate): string {
  const day = startOfLocalDay(date)
  return `${formatWeekday(day)} ${formatDayMonth(day)}`
}

/** «heute», «morgen» oder «Fr 04. Dez.» — für Listen, in denen das Nahe zählt. */
export function formatPlainDateRelative(date: PlainDate, today: PlainDate = todayPlain()): string {
  if (date === today) return 'heute'
  if (date === addPlainDays(today, 1)) return 'morgen'
  if (date === addPlainDays(today, -1)) return 'gestern'
  return formatPlainDate(date)
}

/** Der früheste Tag ab `from` (inklusiv), dessen Wochentag gewählt ist. */
export function nextDateOnWeekdays(from: PlainDate, weekdays: readonly IsoWeekday[]): PlainDate {
  if (weekdays.length === 0) return from
  for (let offset = 0; offset < 7; offset += 1) {
    const candidate = addPlainDays(from, offset)
    if (weekdays.includes(weekdayOfPlain(candidate))) return candidate
  }
  return from
}

// ── Marken ───────────────────────────────────────────────────────────────────

/** Die Zustandsmarke einer Zeile; offen und besorgt brauchen keine. */
export const ITEM_STATE_BADGES: Partial<Record<ItemState, string>> = {
  ON_THE_WAY: 'unterwegs',
  READY: 'bereit',
  RETURNING: 'zurück',
}

/**
 * Die Zeile eines bestellten Artikels: «bestellt bei Digitec · seit gestern».
 * Ohne Ort nur «bestellt · seit …»; leer, wenn der Artikel nicht bestellt ist.
 */
export function orderedLine(
  item: Pick<ProcurementItemDto, 'state' | 'orderedAt' | 'orderedShopName'>,
  today: PlainDate = todayPlain(),
): string {
  if (item.state !== 'ORDERED' || item.orderedAt === null) return ''
  const where = item.orderedShopName ? `bestellt bei ${item.orderedShopName}` : 'bestellt'
  const since = formatPlainDateRelative(localDateOf(new Date(item.orderedAt)), today)
  return `${where} · seit ${since}`
}

export const SHIPMENT_STATE_LABELS: Record<ShipmentState, string> = {
  EXPECTED: 'Erwartet',
  OVERDUE: 'Überfällig',
  READY: 'Abholbereit',
  TO_SEND: 'Zu verschicken',
  DONE: 'Erledigt',
}

export const SHIPMENT_KIND_LABELS: Record<ShipmentEntryKind, string> = {
  EXPECTED: 'Erwartet',
  READY: 'Liegt bereit',
  RETURN: 'Rücksendung',
  SEND: 'Verschicken',
}

/** Hängt an einer offenen Aufgabe (einem Gang, der noch aussteht)? */
export function hasOpenTask(shipment: Pick<ShipmentDto, 'task'>): boolean {
  return shipment.task !== null && !CLOSED_STATUS_CATEGORIES.includes(shipment.task.statusCategory)
}

/** Die Zeile mit Datum, die eine Sendungskarte zeigt. */
export function shipmentDateLine(shipment: ShipmentDto): string | null {
  if (shipment.state === 'DONE') {
    if (!shipment.doneAt) return null
    const verb = shipment.direction === 'IN' ? 'erhalten' : 'abgegeben'
    return `${verb} ${formatPlainDateRelative(localDateOf(new Date(shipment.doneAt)))}`
  }
  if (shipment.state === 'READY') {
    return shipment.pickupUntil
      ? `abholen bis ${formatPlainDateRelative(shipment.pickupUntil)}`
      : 'liegt bereit'
  }
  if (shipment.state === 'TO_SEND') {
    return shipment.sendBy ? `aufgeben bis ${formatPlainDateRelative(shipment.sendBy)}` : null
  }
  return shipment.date ? `erwartet ${formatPlainDateRelative(shipment.date)}` : null
}

// ── Gruppen der Einkaufsliste ────────────────────────────────────────────────

export interface ShopGroup {
  /** `null` = «Ohne Ort». */
  shopId: string | null
  name: string
  /** Art des Hauptorts; `null` bei «Ohne Ort». Online-Gruppen stehen unter «Online bestellen». */
  kind: ShopKind | null
  items: ProcurementItemDto[]
}

/**
 * Gruppen nach Hauptort, alphabetisch; «Ohne Ort» zuletzt.
 *
 * Ein Artikel steht nur unter seinem Hauptladen — sonst stünde die Milch,
 * die es bei Coop und Migros gibt, zweimal auf der Liste und würde doppelt
 * gekauft. Den zweiten Laden erreicht man über «Ich bin bei …».
 */
export function groupByMainShop(items: readonly ProcurementItemDto[]): ShopGroup[] {
  const groups = new Map<string | null, ShopGroup>()
  for (const item of items) {
    const main: ItemShopDto | undefined = item.shops.find((s) => s.shopId === item.mainShopId)
    const key = item.mainShopId
    let group = groups.get(key)
    if (!group) {
      group = {
        shopId: key,
        name: key === null ? 'Ohne Ort' : (main?.shopName ?? 'Ort'),
        kind: key === null ? null : (main?.shopKind ?? 'STORE'),
        items: [],
      }
      groups.set(key, group)
    }
    group.items.push(item)
  }
  return [...groups.values()].sort((a, b) => {
    if (a.shopId === null) return 1
    if (b.shopId === null) return -1
    return a.name.localeCompare(b.name, 'de-CH')
  })
}
