/**
 * Die Offline-Warteschlange der Artikel-Haken im Ladenmodus.
 *
 * Im Laden ist der Empfang oft schlecht. Ein Haken, der dort nicht
 * durchkommt, wartet hier, bis wieder Netz da ist (`flushTicks` in
 * `useItemTicks`). Gespeichert wird in IndexedDB (`planner-offline`,
 * Version 1, Store `ticks`, Schlüssel `itemId`), damit ein Neuladen oder ein
 * vom Betriebssystem beendeter Tab nichts verliert.
 *
 * **Jeder** Zugriff steht in `try/catch`: im privaten Fenster, bei voller
 * Platte oder gesperrten Website-Daten wirft IndexedDB oder fehlt ganz. Dann
 * hält das Modul die Haken in einer `Map` im Speicher — für diesen Tab, aber
 * immerhin. Schlägt IndexedDB mitten in der Sitzung fehl, bleibt es für den
 * Rest der Sitzung beim Speicher; ein Hin und Her zwischen zwei Ablagen
 * würde Haken in der jeweils anderen verstecken.
 *
 * Je Artikel gibt es höchstens **einen** Eintrag: der letzte Zielzustand
 * gewinnt (abhaken, dann zurücknehmen = zurücknehmen). Der Server wertet nur
 * den Zielzustand, darum ist das Nachsenden idempotent.
 */

export interface QueuedTick {
  itemId: string
  workspaceId: string
  acquired: boolean
  shopId: string
  tickPosition: number | null
  tickedAt: string
  queuedAt: string
  attempts: number
}

const DB_NAME = 'planner-offline'
const DB_VERSION = 1
const STORE = 'ticks'

const memory = new Map<string, QueuedTick>()

/** `null` = kein IndexedDB, es gilt die `Map`. Einmal geöffnet, für die Sitzung gemerkt. */
let database: Promise<IDBDatabase | null> | null = null

function openDatabase(): Promise<IDBDatabase | null> {
  database ??= new Promise<IDBDatabase | null>((resolve) => {
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB) {
        resolve(null)
        return
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        try {
          const db = request.result
          if (!db.objectStoreNames.contains(STORE))
            db.createObjectStore(STORE, { keyPath: 'itemId' })
        } catch {
          // Ohne Store scheitert `onsuccess` gleich an der ersten Transaktion —
          // dann greift dort der Rückfall.
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
      // Ein anderer Tab hält eine ältere Version offen: lieber im Speicher
      // weiterarbeiten als den Haken hängen lassen.
      request.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return database
}

/** Nach einem Fehler: für den Rest der Sitzung nur noch die `Map`. */
function fallBackToMemory(): void {
  database = Promise.resolve(null)
}

function done(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB-Fehler'))
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB abgebrochen'))
  })
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB-Fehler'))
  })
}

/** Überschreibt je `itemId` — der letzte Zielzustand gewinnt. */
export async function queueTick(tick: QueuedTick): Promise<void> {
  const db = await openDatabase()
  if (db) {
    try {
      const transaction = db.transaction(STORE, 'readwrite')
      transaction.objectStore(STORE).put({ ...tick })
      await done(transaction)
      return
    } catch {
      fallBackToMemory()
    }
  }
  memory.set(tick.itemId, { ...tick })
}

/** Die wartenden Haken eines Mandanten, nach `queuedAt`. */
export async function pendingTicks(workspaceId: string): Promise<QueuedTick[]> {
  let all: QueuedTick[] = [...memory.values()]
  const db = await openDatabase()
  if (db) {
    try {
      const transaction = db.transaction(STORE, 'readonly')
      const stored = await result(
        transaction.objectStore(STORE).getAll() as IDBRequest<QueuedTick[]>,
      )
      // Die Map ist leer, solange IndexedDB trägt; hat es vorher einmal
      // versagt, stehen dort die Haken aus dieser Zeit.
      all = [...stored.filter((tick) => !memory.has(tick.itemId)), ...all]
    } catch {
      fallBackToMemory()
    }
  }
  return all
    .filter((tick) => tick.workspaceId === workspaceId)
    .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt))
    .map((tick) => ({ ...tick }))
}

/**
 * Entfernt einen Haken — nur, wenn er unverändert ist.
 *
 * Während ein Haken nachgesendet wird, kann derselbe Artikel schon wieder
 * zurückgenommen worden sein. Dieser neuere Zielzustand muss stehen bleiben;
 * deshalb vergleicht die Löschung `queuedAt`, in **einer** Transaktion.
 */
export async function removeTick(itemId: string, queuedAt: string): Promise<void> {
  if (memory.get(itemId)?.queuedAt === queuedAt) memory.delete(itemId)
  const db = await openDatabase()
  if (!db) return
  try {
    const transaction = db.transaction(STORE, 'readwrite')
    const store = transaction.objectStore(STORE)
    const request = store.get(itemId) as IDBRequest<QueuedTick | undefined>
    request.onsuccess = () => {
      if (request.result?.queuedAt === queuedAt) store.delete(itemId)
    }
    await done(transaction)
  } catch {
    fallBackToMemory()
  }
}

/**
 * Zählt einen gescheiterten Versuch — ebenfalls nur bei unverändertem Haken,
 * sonst überschriebe ein alter Stand den neueren Zielzustand.
 */
export async function noteTickAttempt(itemId: string, queuedAt: string): Promise<void> {
  const inMemory = memory.get(itemId)
  if (inMemory?.queuedAt === queuedAt)
    memory.set(itemId, { ...inMemory, attempts: inMemory.attempts + 1 })
  const db = await openDatabase()
  if (!db) return
  try {
    const transaction = db.transaction(STORE, 'readwrite')
    const store = transaction.objectStore(STORE)
    const request = store.get(itemId) as IDBRequest<QueuedTick | undefined>
    request.onsuccess = () => {
      const stored = request.result
      if (stored?.queuedAt === queuedAt) store.put({ ...stored, attempts: stored.attempts + 1 })
    }
    await done(transaction)
  } catch {
    fallBackToMemory()
  }
}

/** Beim Abmelden: nichts darf in die nächste Sitzung hinüberwandern. */
export async function clearTicks(): Promise<void> {
  memory.clear()
  const db = await openDatabase()
  if (!db) return
  try {
    const transaction = db.transaction(STORE, 'readwrite')
    transaction.objectStore(STORE).clear()
    await done(transaction)
  } catch {
    fallBackToMemory()
  }
}
