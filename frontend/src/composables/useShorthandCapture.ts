import {
  localDateOf,
  matchShop,
  parseItemShorthand,
  parseShipmentShorthand,
  resolveShopQuery,
  shopNameFromQuery,
} from '@planner/shared'
import { computed, ref } from 'vue'
import { ApiError } from '@/api/client'
import {
  useCreateProcurementItem,
  useCreateShipment,
  useCreateShop,
  useCreateTask,
  useDeleteProcurementItem,
  useDeleteShipment,
  useShops,
} from '@/api/queries'
import { showNotice } from '@/composables/useNotices'
import type { NewEntryContext, ShorthandKind } from '@/lib/new-entry'
import { itemRequestFrom, shipmentDraftFrom } from '@/lib/quick-capture'

/**
 * Direktes Anlegen aus der Kurzschrift-Zeile (`docs/spec-erfassen.md`, 6.1;
 * Logik aus der früheren Schnellerfassung `QuickCapture.vue`).
 *
 * - **Aufgabe:** der Titel genügt. Ist gerade nach einem Tag gefiltert,
 *   bekommt sie diesen Tag — sonst verschwände sie nach dem Anlegen sofort
 *   aus der Liste, in der man steht.
 * - **Besorgung:** «Milch 2l @coop bis fr» → ein Artikel. Fehler der
 *   Kurzschrift blockieren. Unbekannte Läden werden **jetzt** angelegt
 *   (nacheinander), mehrdeutige fallen weg.
 * - **Sendung:** «abholen @post bis 12.12.» → eine Sendung, bei «liegt
 *   bereit» und Rücksendung/Verschicken mit Ort samt eingeplantem Gang.
 *
 * Jedes Anlegen meldet sich wie bisher, die Besorgung und die Sendung mit
 * «Rückgängig».
 */
export function useShorthandCapture(context: () => NewEntryContext) {
  const createTask = useCreateTask()
  const createItem = useCreateProcurementItem()
  const createShipment = useCreateShipment()
  const createShop = useCreateShop()
  const deleteItem = useDeleteProcurementItem()
  const deleteShipment = useDeleteShipment()
  const shops = useShops()
  const shopList = computed(() => shops.data.value ?? [])

  const error = ref('')
  const busy = ref(false)
  const pending = computed(
    () =>
      busy.value ||
      createTask.isPending.value ||
      createItem.isPending.value ||
      createShipment.isPending.value,
  )

  /**
   * Löst ein `@`-Wort zu einer Laden-Id auf und legt unbekannte Läden an.
   *
   * Mehrdeutig → `null` (das Wort fällt weg, die Vorschau hat es
   * durchgestrichen). Hat jemand den Namen inzwischen angelegt (409
   * `SHOP_NAME_TAKEN`), werden die Läden neu geladen und erneut gesucht.
   */
  async function resolveShop(query: string): Promise<string | null> {
    const resolved = resolveShopQuery(query, shopList.value)
    if (resolved.kind === 'MATCH') return resolved.shopId
    if (resolved.kind === 'AMBIGUOUS') return null
    try {
      const shop = await createShop.mutateAsync({ name: shopNameFromQuery(query) })
      return shop.id
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 409) {
        const fresh = await shops.refetch()
        return matchShop(query, fresh.data ?? [])
      }
      throw caught
    }
  }

  /** Nacheinander, nicht parallel: zweimal «@coop» soll nur einen Laden anlegen. */
  async function resolveShops(queries: readonly string[]): Promise<string[]> {
    const ids: string[] = []
    for (const query of queries) {
      const id = await resolveShop(query)
      if (id && !ids.includes(id)) ids.push(id)
    }
    return ids
  }

  /** `false`: nicht angelegt, der Grund steht in `error`. */
  async function captureItem(text: string): Promise<boolean> {
    const parsed = parseItemShorthand(text, localDateOf(new Date()))
    if (parsed.errors.length) {
      error.value = parsed.errors.join(' ')
      return false
    }
    const request = itemRequestFrom(parsed, await resolveShops(parsed.shopQueries))
    const result = await createItem.mutateAsync(request)
    if (result.relisted) {
      showNotice('Wieder auf die Liste gesetzt', result.item.name)
      return true
    }
    showNotice('Auf die Einkaufsliste gesetzt', result.item.name, {
      label: 'Rückgängig',
      run: async () => {
        await deleteItem.mutateAsync(result.item.id)
      },
    })
    return true
  }

  async function captureShipment(text: string): Promise<boolean> {
    const parsed = parseShipmentShorthand(text, localDateOf(new Date()))
    const shopId = parsed.merchantQuery ? await resolveShop(parsed.merchantQuery) : null
    const placeId = parsed.placeQuery ? await resolveShop(parsed.placeQuery) : null
    const { kind: _kind, ...request } = shipmentDraftFrom(parsed, { shopId, placeId }, new Date())
    const result = await createShipment.mutateAsync({ ...request, direction: parsed.direction })
    const planned = result.taskId
      ? result.taskCreated
        ? ' · Aufgabe angelegt'
        : ' · an einen Gang angehängt'
      : ''
    const undo = result.undo
    showNotice(
      'Sendung erfasst',
      `${result.shipment.title}${planned}`,
      undo?.kind === 'DELETE_SHIPMENT'
        ? {
            label: 'Rückgängig',
            run: async () => {
              await deleteShipment.mutateAsync(undo.shipmentId)
            },
          }
        : undefined,
    )
    return true
  }

  async function captureTask(text: string): Promise<boolean> {
    const tagId = context().tagId || null
    await createTask.mutateAsync({ title: text, ...(tagId ? { tagIds: [tagId] } : {}) })
    showNotice('Aufgabe angelegt', text)
    return true
  }

  /** Legt an; `true`, wenn etwas angelegt wurde. Fehler stehen in `error`. */
  async function capture(kind: ShorthandKind, rawText: string): Promise<boolean> {
    const text = rawText.trim()
    if (!text || pending.value) return false
    error.value = ''
    busy.value = true
    try {
      if (kind === 'item') return await captureItem(text)
      if (kind === 'shipment') return await captureShipment(text)
      return await captureTask(text)
    } catch (caught) {
      error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
      return false
    } finally {
      busy.value = false
    }
  }

  return { capture, error, pending, shops: shopList }
}
