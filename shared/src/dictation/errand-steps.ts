import type { ShopKind } from '../constants.js'
import type { DictationErrand, DictationShopRef } from '../contracts/dictation.js'
import { shopRef, shopRefKey } from './collector.js'

/**
 * Welche Schritte einer diktierten Aufgabe ein Einkaufsgang werden
 * (`docs/entwurf-mehrteilige-aufgaben.md`, 8.3): «Einkauf Baumarkt», zu dem
 * dasselbe Diktat Besorgungen mit genau diesem Ort nennt.
 *
 * Gerechnet wird auf dem Gerät über alle Karten, denn der Server übernimmt
 * Karte für Karte und kennt die Besorgungen dann nicht. So steht es schon in
 * der Prüfliste, und eine verworfene Besorgung wirkt sofort.
 */

export interface ErrandTask {
  entryId: string
  /** Ein Abschnitt ist ein Diktat; nur was zusammen gesagt wurde, gehört zusammen. */
  sectionId: string
  steps: readonly string[]
}

export interface ErrandItem {
  sectionId: string
  shops: readonly DictationShopRef[]
}

type Shops = ReadonlyArray<{ id: string; name: string; kind?: ShopKind }>

const ERRAND_STEP =
  /^\s*einkauf(?:en)?[\s:–-]+(?:(?:in der|in den|bei der|im|in|beim|bei|zum|zur)\s+)?(.+)$/i

/** «Baumarkt: Kabelkanäle» oder «Baumarkt (Kabelkanäle)»: Was dort zu kaufen ist, gehört nicht zum Ort. */
const PLACE_EXTRA = /\s*(?::|\((?!\s*online\s*\))).*$/i

/**
 * `tasks`: angehakte, übernehmbare Aufgaben in der Reihenfolge der Karten,
 * `items`: angehakte, übernehmbare und schon übernommene Besorgungen. Je Ort und
 * Abschnitt höchstens ein Gang, der erste passende Schritt. Kein Gang bei
 * Online-Orten, gelöschten und weiterhin mehrdeutigen Orten.
 */
export function errandSteps(
  tasks: readonly ErrandTask[],
  items: readonly ErrandItem[],
  shops: Shops,
): Map<string, DictationErrand[]> {
  const errands = new Map<string, DictationErrand[]>()
  const wanted = new Map<string, Map<string, DictationShopRef>>()
  for (const { sectionId, shops: refs } of items) {
    const places = wanted.get(sectionId) ?? new Map<string, DictationShopRef>()
    wanted.set(sectionId, places)
    for (const ref of refs) {
      const known = knownRef(ref, shops)
      if (known !== null) places.set(shopRefKey(known), known)
    }
  }

  for (const { entryId, sectionId, steps } of tasks) {
    const places = wanted.get(sectionId)
    if (!places) continue
    for (const title of steps) {
      const place = ERRAND_STEP.exec(title)?.[1]
      if (place === undefined) continue
      const shop =
        wantedPlace(shopRef(place, shops), places) ??
        wantedPlace(shopRef(place.replace(PLACE_EXTRA, ''), shops), places)
      if (shop === null || shop.kind === 'AMBIGUOUS') continue
      errands.set(entryId, [...(errands.get(entryId) ?? []), { title, shop }])
      places.delete(shopRefKey(shop))
    }
  }
  return errands
}

/** Ein Ort vor Ort, den es gibt oder geben wird; ein inzwischen angelegter ist kein neuer mehr. */
function knownRef(ref: DictationShopRef, shops: Shops): DictationShopRef | null {
  if (ref.kind === 'AMBIGUOUS') return null
  const again = ref.kind === 'NEW' ? shopRef(ref.newShop, shops) : ref
  if (again?.kind !== 'MATCH') return ref.kind === 'NEW' && !ref.online ? ref : null
  const shop = shops.find(({ id }) => id === again.shopId)
  return shop && shop.kind !== 'ONLINE' ? again : null
}

/** Der Ort des Schritts unter denen der Besorgungen; ein mehrdeutiger gilt, wenn genau einer passt. */
function wantedPlace(
  said: DictationShopRef | null,
  places: ReadonlyMap<string, DictationShopRef>,
): DictationShopRef | null {
  if (said === null) return null
  if (said.kind !== 'AMBIGUOUS') return places.get(shopRefKey(said)) ?? null
  const fitting = [...places.values()].filter(
    (ref) => ref.kind === 'MATCH' && said.shopIds.includes(ref.shopId),
  )
  return fitting.length === 1 ? fitting[0]! : null
}
