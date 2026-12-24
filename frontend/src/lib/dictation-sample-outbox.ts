import type { DictationSampleRequest } from '@planner/shared'
import { ApiError } from '@/api/client'
import { openDatabase } from './dictation-drafts'

/**
 * Der Postausgang der aufbewahrten Diktate: Am Ende eines Durchgangs kommt die
 * Meldung hierher und geht im Hintergrund an den Server. So wartet das
 * Übernehmen nie darauf, und ohne Empfang geht nichts verloren.
 *
 * Gespeichert in derselben IndexedDB wie das offene Diktat
 * (`planner-dictation`, Store `records`), je Lauf unter einem eigenen
 * Schlüssel: Zwei Tabs überschreiben sich nicht, und eine Wiederholung
 * ersetzt sich selbst. Der Server speichert je Lauf höchstens einmal.
 *
 * Nichts hier wirft nach aussen.
 */

const KEY_PREFIX = 'sample:'
const STORE = 'records'
/** Älteres wird nicht mehr geschickt (wie ein wartendes Diktat). */
export const OUTBOX_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

export interface OutboxItem {
  key: string
  workspaceId: string
  userId: string
  queuedAt: number
  /** Nicht vorher senden: solange «Rückgängig» nach dem Verwerfen gilt. */
  notBefore: number
  request: DictationSampleRequest
}

export interface OutboxBackend {
  list(): Promise<OutboxItem[]>
  put(item: OutboxItem): Promise<void>
  remove(key: string): Promise<void>
}

export function memoryOutbox(): OutboxBackend {
  const items = new Map<string, OutboxItem>()
  return {
    list: async () => [...items.values()],
    put: async (item) => void items.set(item.key, item),
    remove: async (key) => void items.delete(key),
  }
}

/** Je Zugriff eine kurze Verbindung (iOS schliesst lange offene); ohne IndexedDB der Tab. */
export function indexedDbOutbox(): OutboxBackend {
  const fallback = memoryOutbox()

  async function access<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T | undefined> {
    const db = await openDatabase()
    if (!db) throw new Error('IndexedDB fehlt')
    try {
      return await new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode)
        const request = run(transaction.objectStore(STORE))
        transaction.oncomplete = () => resolve(request.result)
        transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB-Fehler'))
        transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB abgebrochen'))
      })
    } finally {
      db.close()
    }
  }

  return {
    async list() {
      const kept = await fallback.list()
      try {
        const stored = await access('readonly', (store) =>
          store.getAll(IDBKeyRange.bound(KEY_PREFIX, `${KEY_PREFIX}\uffff`)),
        )
        return [...kept, ...((stored ?? []) as OutboxItem[])]
      } catch {
        return kept
      }
    },
    async put(item) {
      try {
        // Über JSON: IndexedDB klont keine Vue-Proxys.
        const plain = JSON.parse(JSON.stringify(item)) as OutboxItem
        await access('readwrite', (store) => store.put(plain))
      } catch {
        await fallback.put(item)
      }
    },
    async remove(key) {
      await fallback.remove(key)
      try {
        await access('readwrite', (store) => store.delete(key))
      } catch {
        // Bleibt liegen: Der Server nimmt die Wiederholung nicht nochmals auf.
      }
    },
  }
}

/** Endgültig abgelehnt? Sonst später nochmals (kein Empfang, 5xx, abgemeldet, zu viele). */
export function isFinalRejection(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    ![401, 408, 429].includes(error.status)
  )
}

export interface SampleOutboxDeps {
  backend: OutboxBackend
  send(request: DictationSampleRequest): Promise<void>
  /** Wer angemeldet ist; fremde Meldungen bleiben liegen, bis sie verfallen. */
  person(): { workspaceId: string; userId: string } | null
  now(): number
  setTimer(run: () => void, ms: number): void
}

export interface SampleOutbox {
  add(requests: readonly DictationSampleRequest[], delayMs?: number): Promise<void>
  /** Nach «Rückgängig»: Diese Läufe sind doch nicht zu Ende. */
  drop(parseIds: readonly string[]): Promise<void>
  /** Schalter ausgeschaltet: nur ausdrücklich Gemeldetes bleibt. */
  dropUnflagged(): Promise<void>
  /**
   * Vor «Alle löschen»: nichts Wartendes der angemeldeten Person geht mehr
   * hinaus, und eine laufende Sendung ist vorbei. Sonst käme danach noch etwas an.
   */
  dropAll(): Promise<void>
  flush(): Promise<void>
}

export function createSampleOutbox(deps: SampleOutboxDeps): SampleOutbox {
  let running: Promise<void> | null = null
  let again = false
  /** Zurückgenommen, während ein Durchgang läuft: Er arbeitet mit seiner eigenen Liste. */
  const dropped = new Set<string>()

  async function drain(): Promise<void> {
    const person = deps.person()
    const items = await deps.backend.list()
    let next = Infinity
    for (const item of items.sort((a, b) => a.queuedAt - b.queuedAt)) {
      if (dropped.has(item.key)) continue
      const now = deps.now()
      if (now - item.queuedAt > OUTBOX_MAX_AGE_MS) {
        await deps.backend.remove(item.key)
        continue
      }
      if (item.userId !== person?.userId || item.workspaceId !== person.workspaceId) continue
      if (item.notBefore > now) {
        next = Math.min(next, item.notBefore - now)
        continue
      }
      try {
        await deps.send(item.request)
      } catch (error) {
        // Kein Empfang oder Störung: alles Weitere scheiterte auch; der nächste Anstoss versucht es.
        if (!isFinalRejection(error)) break
      }
      await deps.backend.remove(item.key)
    }
    if (next !== Infinity) deps.setTimer(() => void flush(), next)
  }

  async function flush(): Promise<void> {
    if (running) {
      again = true
      return running
    }
    running = (async () => {
      do {
        again = false
        await drain().catch(() => undefined)
      } while (again)
    })()
    try {
      await running
    } finally {
      running = null
    }
  }

  async function drop(keys: readonly string[]): Promise<void> {
    for (const key of keys) dropped.add(key)
    for (const key of keys) await deps.backend.remove(key).catch(() => undefined)
  }

  /** Alles Wartende der angemeldeten Person, auf das `match` zutrifft. */
  async function dropWhere(match: (item: OutboxItem) => boolean): Promise<void> {
    const person = deps.person()
    const items = await deps.backend.list().catch(() => [])
    await drop(
      items.filter((item) => item.userId === person?.userId && match(item)).map((item) => item.key),
    )
    await running
  }

  return {
    async add(requests, delayMs = 0) {
      const person = deps.person()
      if (!person || requests.length === 0) return
      const now = deps.now()
      for (const request of requests) {
        dropped.delete(`${KEY_PREFIX}${request.parseId}`)
        await deps.backend
          .put({
            key: `${KEY_PREFIX}${request.parseId}`,
            ...person,
            queuedAt: now,
            notBefore: now + delayMs,
            request,
          })
          .catch(() => undefined)
      }
      await flush()
    },
    drop: (parseIds) => drop(parseIds.map((id) => `${KEY_PREFIX}${id}`)),
    dropUnflagged: () => dropWhere((item) => !item.request.flagged),
    dropAll: () => dropWhere(() => true),
    flush,
  }
}
