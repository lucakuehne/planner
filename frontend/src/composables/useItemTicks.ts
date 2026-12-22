import type {
  AcquireItemRequest,
  ItemState,
  ProcurementItemDto,
  ProcurementItemListDto,
  ShopModeDto,
} from '@planner/shared'
import { useQueryClient, type QueryClient } from '@tanstack/vue-query'
import { ref, toValue, type MaybeRefOrGetter, type Ref } from 'vue'
import type { ApiError } from '@/api/client'
import { postItemAcquire } from '@/api/queries'
import { qk } from '@/api/queryKeys'
import { showNotice } from '@/composables/useNotices'
import {
  noteTickAttempt,
  pendingTicks,
  queueTick,
  removeTick,
  type QueuedTick,
} from '@/lib/offline-ticks'
import { useSessionStore } from '@/stores/session'

/**
 * Artikel abhaken — in der Liste wie im Laden, mit Offline-Warteschlange.
 *
 * Ein Haken wirkt sofort (optimistisch im Cache), die Anfrage läuft danach
 * mit 8 s Zeitlimit. Was geschieht, wenn sie scheitert, hängt am Ort:
 *
 * - **Im Ladenmodus** (`shopId` gesetzt) geht ein Haken bei Netzfehler,
 *   Zeitüberschreitung, 5xx/408/429 oder 401 in die Warteschlange und wird
 *   später nachgesendet — im Laden ist Empfang oft Glückssache, und man will
 *   weiter abhaken, nicht warten.
 * - **In der Liste** wird derselbe Fehler zurückgenommen, mit Hinweis. Dort
 *   sitzt man selten ohne Netz, und ein still wartender Haken auf dem
 *   Desktop wäre eine Überraschung.
 * - Andere 4xx (gelöscht, keine Rechte) nimmt beides zurück: Nachsenden
 *   würde daran nichts ändern.
 *
 * **Überlagerung:** Wartende Haken liegen **über** den Serverdaten
 * (`overlayPendingTicks`). Beim Wiederverbinden entwertet `useServerEvents`
 * alle Abfragen, *bevor* `flushTicks` läuft; ohne Überlagerung tauchten
 * abgehakte Artikel kurz — bei einem Fehlschlag dauerhaft — wieder auf.
 *
 * **`tickPosition`** zählt je Einkauf ab 0, nur im Speicher: der Ladenmodus
 * ruft beim Einhängen `startTrip()`. So liegen die Positionen zweier Einkäufe
 * auf derselben Skala, und der Server mittelt Vergleichbares zur
 * Gangreihenfolge. Ausserhalb des Ladenmodus lernt ein Haken nichts.
 */

/** Was die Warteschlange von aussen braucht — in Tests ersetzbar. */
export interface TickEnvironment {
  queryClient: QueryClient | null
  workspaceId: () => string | null
  send: (itemId: string, body: AcquireItemRequest, signal: AbortSignal) => Promise<unknown>
  notify: (title: string, body: string) => void
  isOnline: () => boolean
  now: () => Date
  timeoutMs: number
}

const environment: TickEnvironment = {
  queryClient: null,
  workspaceId: () => null,
  send: (itemId, body, signal) => postItemAcquire(itemId, body, signal),
  notify: (title, body) => showNotice(title, body),
  isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  now: () => new Date(),
  timeoutMs: 8_000,
}

export function configureItemTicks(overrides: Partial<TickEnvironment>): void {
  Object.assign(environment, overrides)
}

/** Die wartenden Haken des aktuellen Mandanten — für Überlagerung und Zähler. */
const pending = ref<QueuedTick[]>([])
/** Nächste `tickPosition` je Laden, für den laufenden Einkauf. */
const tripCounters = new Map<string, number>()
let flushing: Promise<void> | null = null
let lastQueuedAt = 0

const NO_RECEPTION = 'Kein Empfang – der Haken wurde nicht gespeichert.'

/** Ein Einkauf beginnt: die Positionen dieses Ladens zählen wieder ab 0. */
export function startTrip(shopId: string): void {
  tripCounters.set(shopId, 0)
}

function nextTickPosition(shopId: string): number {
  const position = tripCounters.get(shopId) ?? 0
  tripCounters.set(shopId, position + 1)
  return position
}

/**
 * Abmelden: was im Speicher zur Sitzung gehört, weg — der Zähler «n Haken
 * warten» und die Einkaufspositionen. Die Warteschlange selbst leert
 * `clearTicks`.
 */
export function resetTickSession(): void {
  pending.value = []
  tripCounters.clear()
}

export async function refreshPendingTicks(): Promise<QueuedTick[]> {
  const workspaceId = environment.workspaceId()
  pending.value = workspaceId ? await pendingTicks(workspaceId) : []
  return pending.value
}

// ── Zustand eines abgehakten Artikels ────────────────────────────────────────

/**
 * Der Zustand, den ein Artikel nach dem Haken zeigt — bis der Server
 * antwortet. Eine laufende Rücksendung bleibt «zurück» (der Server sieht das
 * genauso); beim Zurücknehmen zählen offene Pakete wie in `itemState`, danach
 * eine Bestellung (`orderedAt` liefert der Server nur, solange sie zählt).
 */
function stateAfterTick(item: ProcurementItemDto, acquired: boolean): ItemState {
  if (item.state === 'RETURNING') return 'RETURNING'
  if (acquired) return 'ACQUIRED'
  const open = item.shipments.filter((s) => s.direction === 'IN' && s.state !== 'DONE')
  if (open.some((s) => s.state === 'READY')) return 'READY'
  if (open.length > 0) return 'ON_THE_WAY'
  if (item.orderedAt !== null) return 'ORDERED'
  return 'OPEN'
}

export function applyTick(
  item: ProcurementItemDto,
  acquired: boolean,
  at: string,
): ProcurementItemDto {
  return {
    ...item,
    acquiredAt: acquired ? (item.acquiredAt ?? at) : null,
    state: stateAfterTick(item, acquired),
  }
}

/**
 * Legt die wartenden Haken über die Serverdaten: der Zielzustand aus der
 * Warteschlange gewinnt.
 */
export function overlayPendingTicks(
  items: readonly ProcurementItemDto[],
  queue: readonly QueuedTick[],
): ProcurementItemDto[] {
  if (queue.length === 0) return [...items]
  const byItem = new Map(queue.map((tick) => [tick.itemId, tick]))
  return items.map((item) => {
    const tick = byItem.get(item.id)
    if (!tick || tick.acquired === (item.acquiredAt !== null)) return item
    return applyTick(item, tick.acquired, tick.tickedAt)
  })
}

// ── Cache ────────────────────────────────────────────────────────────────────

const ITEM_LISTS = [...qk.procurement.all, 'items']
const SHOP_MODES = [...qk.procurement.all, 'shop-mode']

type Snapshot = Array<[readonly unknown[], unknown]>

function applyOptimistic(
  queryClient: QueryClient,
  itemId: string,
  acquired: boolean,
  at: string,
): Snapshot {
  /*
   * Laufende Abfragen abbrechen: ein Neuladen, das *vor* diesem Haken
   * losging (etwa nach dem Haken davor), käme sonst danach an und
   * überschriebe ihn — der Artikel spränge kurz zurück. Das Abbrechen setzt
   * den Cache sofort (synchron) auf den Stand vor dem Laden zurück; danach
   * erst den Schnappschuss nehmen und den Haken darüberlegen.
   */
  for (const queryKey of [ITEM_LISTS, SHOP_MODES, qk.procurement.item(itemId)]) {
    void queryClient.cancelQueries({ queryKey })
  }
  const snapshot: Snapshot = [
    ...queryClient.getQueriesData({ queryKey: ITEM_LISTS }),
    ...queryClient.getQueriesData({ queryKey: SHOP_MODES }),
    ...queryClient.getQueriesData({ queryKey: qk.procurement.item(itemId) }),
  ]
  const patch = (item: ProcurementItemDto) =>
    item.id === itemId ? applyTick(item, acquired, at) : item
  queryClient.setQueriesData<ProcurementItemListDto>({ queryKey: ITEM_LISTS }, (old) =>
    old ? { ...old, items: old.items.map(patch) } : old,
  )
  queryClient.setQueriesData<ShopModeDto>({ queryKey: SHOP_MODES }, (old) =>
    old ? { ...old, items: old.items.map(patch) } : old,
  )
  queryClient.setQueriesData<ProcurementItemDto>(
    { queryKey: qk.procurement.item(itemId) },
    (old) => (old ? patch(old) : old),
  )
  return snapshot
}

function rollback(queryClient: QueryClient | null, snapshot: Snapshot): void {
  if (!queryClient) return
  for (const [key, data] of snapshot) queryClient.setQueryData(key, data)
}

function invalidate(queryClient: QueryClient | null): void {
  if (!queryClient) return
  void queryClient.invalidateQueries({ queryKey: qk.procurement.all })
  void queryClient.invalidateQueries({ queryKey: ['today'] })
}

// ── Senden ───────────────────────────────────────────────────────────────────

/**
 * `retry`: später nochmal (Netz, Zeitlimit, Server, 401 — der Client erneuert
 * die Anmeldung, und Abmelden leert die Warteschlange ohnehin).
 * `gone`: 403/404 — der Artikel ist weg oder gehört nicht mehr zu uns.
 * `rejected`: jeder andere 4xx; Nachsenden änderte nichts daran.
 */
type FailureKind = 'retry' | 'gone' | 'rejected'

/**
 * Am Namen erkannt, nicht mit `instanceof`: nach einem Hot-Reload kann es
 * zwei Instanzen des Client-Moduls geben (Repo-Gedächtnis), und ein 404 aus
 * der anderen würde dann als Netzfehler endlos nachgesendet.
 */
function isApiError(error: unknown): error is ApiError {
  return (
    error instanceof Error &&
    error.name === 'ApiError' &&
    typeof (error as Partial<ApiError>).status === 'number'
  )
}

function classify(error: unknown): FailureKind {
  if (isApiError(error)) {
    if (error.status === 401 || error.status === 408 || error.status === 429) return 'retry'
    if (error.status >= 500) return 'retry'
    if (error.status === 403 || error.status === 404) return 'gone'
    return 'rejected'
  }
  // TypeError (fetch ohne Netz), AbortError (Zeitlimit) und alles Unbekannte.
  return 'retry'
}

async function send(itemId: string, body: AcquireItemRequest): Promise<void> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), environment.timeoutMs)
  try {
    await environment.send(itemId, body, controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

function nextQueuedAt(): string {
  const now = Math.max(environment.now().getTime(), lastQueuedAt + 1)
  lastQueuedAt = now
  return new Date(now).toISOString()
}

export type TickOutcome = 'sent' | 'queued' | 'failed'

/**
 * Hakt einen Artikel ab oder nimmt den Haken zurück.
 *
 * `shopId` gesetzt = Ladenmodus (lernt die Gangreihenfolge, darf warten);
 * `null` = Liste.
 */
export async function tickItem(
  item: ProcurementItemDto,
  acquired: boolean,
  shopId: string | null,
): Promise<TickOutcome> {
  const queryClient = environment.queryClient
  const tickedAt = environment.now().toISOString()
  const workspaceId = environment.workspaceId()
  // Warten darf ein Haken nur im Laden — und nur, wenn er einem Mandanten gehört.
  const canQueue = shopId !== null && workspaceId !== null
  const tickPosition = shopId !== null && acquired ? nextTickPosition(shopId) : null
  const body: AcquireItemRequest =
    shopId !== null ? { acquired, shopId, tickPosition, tickedAt } : { acquired }
  const snapshot = queryClient ? applyOptimistic(queryClient, item.id, acquired, tickedAt) : []
  const earlier = pending.value.find((tick) => tick.itemId === item.id)

  const enqueue = async (): Promise<TickOutcome> => {
    await queueTick({
      itemId: item.id,
      workspaceId: workspaceId!,
      acquired,
      shopId: shopId!,
      tickPosition,
      tickedAt,
      queuedAt: nextQueuedAt(),
      attempts: 0,
    })
    await refreshPendingTicks()
    return 'queued'
  }

  if (!environment.isOnline()) {
    if (canQueue) return enqueue()
    rollback(queryClient, snapshot)
    environment.notify('Besorgen', NO_RECEPTION)
    return 'failed'
  }

  try {
    // Läuft gerade das Nachsenden, erst dessen Ende abwarten: es könnte einen
    // älteren Haken desselben Artikels schicken, der nach diesem ankäme und
    // ihn umdrehte.
    if (flushing) await flushing.catch(() => undefined)
    await send(item.id, body)
  } catch (error) {
    const kind = classify(error)
    if (kind === 'retry' && canQueue) return enqueue()
    rollback(queryClient, snapshot)
    if (kind === 'retry') {
      environment.notify('Besorgen', NO_RECEPTION)
    } else {
      environment.notify(
        'Besorgen',
        error instanceof Error && error.message
          ? error.message
          : 'Der Haken liess sich nicht speichern.',
      )
      invalidate(queryClient)
    }
    return 'failed'
  }

  // Ein älterer, noch wartender Haken desselben Artikels ist jetzt überholt —
  // nachgesendet würde er den gerade gespeicherten Zustand umdrehen.
  if (earlier) {
    await removeTick(item.id, earlier.queuedAt)
    await refreshPendingTicks()
  }
  invalidate(queryClient)
  return 'sent'
}

/**
 * Schickt die wartenden Haken nach — nacheinander, in der Reihenfolge des
 * Abhakens. Läuft schon ein Durchgang, hängt sich der Aufruf an ihn.
 */
export function flushTicks(): Promise<void> {
  flushing ??= runFlush().finally(() => {
    flushing = null
  })
  return flushing
}

async function runFlush(): Promise<void> {
  const queue = await refreshPendingTicks()
  if (queue.length === 0 || !environment.isOnline()) return

  let changed = false
  let dropped = 0
  for (const tick of queue) {
    try {
      await send(tick.itemId, {
        acquired: tick.acquired,
        shopId: tick.shopId,
        tickPosition: tick.tickPosition,
        tickedAt: tick.tickedAt,
      })
      await removeTick(tick.itemId, tick.queuedAt)
      changed = true
    } catch (error) {
      if (classify(error) === 'retry') {
        // Abbruch: die übrigen hätten dasselbe Netz. Später wieder.
        await noteTickAttempt(tick.itemId, tick.queuedAt)
        break
      }
      await removeTick(tick.itemId, tick.queuedAt)
      dropped += 1
      changed = true
    }
  }

  await refreshPendingTicks()
  if (dropped > 0) {
    environment.notify(
      'Besorgen',
      dropped === 1
        ? 'Ein Haken liess sich nicht nachtragen.'
        : `${dropped} Haken liessen sich nicht nachtragen.`,
    )
  }
  if (changed) invalidate(environment.queryClient)
}

/** Die wartenden Haken — Zähler im Ladenmodus, Überlagerung überall. */
export function usePendingTicks(): Ref<QueuedTick[]> {
  return pending
}

/**
 * Abhaken in einer Komponente. `shopId` gesetzt = Ladenmodus.
 */
export function useItemTicks(shopId: MaybeRefOrGetter<string | null> = null) {
  const queryClient = useQueryClient()
  const session = useSessionStore()
  configureItemTicks({
    queryClient,
    workspaceId: () => session.user?.workspaceId ?? null,
  })
  void refreshPendingTicks()

  return {
    tick: (item: ProcurementItemDto, acquired: boolean): Promise<TickOutcome> =>
      tickItem(item, acquired, toValue(shopId) ?? null),
    pending,
    flush: flushTicks,
    startTrip: (): void => {
      const id = toValue(shopId)
      if (id) startTrip(id)
    },
  }
}
