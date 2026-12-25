import {
  DICTATION_DRAFT_KINDS,
  DICTATION_ENTITY_KINDS,
  dictationSampleWireCardSchema,
  dictationShopRefSchema,
  storedDictationDraftSchema,
  storedModelEntrySchema,
  type DictationAnswer,
  type DictationEntityKind,
  type DictationKindHistory,
  type DictationReviewCard,
  type DictationSampleWireCard,
  type DictationShopRef,
} from '@planner/shared'
import { z } from 'zod'

/**
 * Der Gerätespeicher des Diktats (`docs/spec-diktat.md`, 5.2).
 *
 * Der Text bleibt auf dem Gerät, vom ersten diktierten Wort an, bis
 * übernommen oder verworfen ist (danach bewahrt ihn der Server auf, wenn die
 * Person das nicht ausgeschaltet hat, `lib/dictation-samples.ts`): auch bei einem Anruf, einem App-Wechsel,
 * ohne Empfang und bei Fehlern. Gespeichert wird in einer **eigenen**
 * IndexedDB `planner-dictation` (Version 1, Store `records`, Schlüssel
 * `key`), genau ein Datensatz `key: 'open'`, denn es gibt höchstens eine
 * offene Prüfliste. `planner-offline` (Haken im Ladenmodus) bleibt
 * unangetastet.
 *
 * **Jeder** Zugriff steht in `try/catch`: im privaten Fenster, bei voller
 * Platte oder gesperrten Website-Daten wirft IndexedDB oder fehlt ganz. Dann
 * gilt für den Rest der Sitzung ein Speicher im Tab, wie in
 * `offline-ticks.ts`. Eine verlorene Verbindung (iOS schliesst sie nach
 * längerem Hintergrund) wird zuerst einmal neu geöffnet.
 */

/**
 * Der Stand eines Diktats (`docs/spec-diktat-geraete-stufe2.md`, B.1):
 *
 * - `DRAFT`: Text wird geschrieben oder nach einem endgültigen Fehler wieder
 *   bearbeitet; ohne `parseId`.
 * - `QUEUED` (Stufe 2): wartet auf das Aufteilen, mit gespeicherter
 *   `parseId` und `dictatedAt`; der Text ist nur über «Bearbeiten» änderbar.
 * - `PARSING`: Eine Anfrage mit dieser `parseId` ist unterwegs oder war es,
 *   als die App beendet wurde (verwaist). Seit Stufe 2 nie mit `lastError`.
 * - `REVIEW`: aufgeteilt, Karten in der Prüfliste.
 */
export type DictationSectionState = 'DRAFT' | 'QUEUED' | 'PARSING' | 'REVIEW'

/** Ein Diktat der Prüfliste: der Text und sein Stand. */
export interface DictationSection {
  sectionId: string
  text: string
  /** Gesetzt ab `QUEUED`. In `QUEUED` und `PARSING` nie `null`. */
  parseId: string | null
  /**
   * Ging eine Anfrage mit dieser `parseId` schon hinaus? Dann ist ungewiss,
   * ob der Server gerechnet hat (ein bezahltes Ergebnis ist möglich).
   */
  parseIdSent: boolean
  /**
   * Gerätezeit beim ersten Absenden bzw. beim Ablegen ohne Empfang; nach der
   * Antwort der wirksame Wert.
   */
  dictatedAt: string | null
  state: DictationSectionState
  lastError: { code: string | null; message: string } | null
  /**
   * Ab `REVIEW`: was die KI je Karte vorschlug und was davon übernommen wurde,
   * für das aufbewahrte Diktat. Fehlt bei Abschnitten von vor dem 24.12.2026.
   */
  trace?: DictationSampleWireCard[]
  /** «Schlecht erkannt – aufbewahren» gedrückt. */
  flagged?: { note: string | null }
}

/** Eine Karte der Prüfliste samt Haken und Art-Verlauf. */
export interface DictationCard extends DictationReviewCard, DictationKindHistory {
  sectionId: string
  lastError: { message: string; path: string | null } | null
  /** «Als eigene Aufgaben»: aus einer Unteraufgabe dieser Karte (`entryId`) entstanden. */
  splitFrom?: string
  /** Antworten auf Rückfragen der Karte (`answerCard`). Ob eine noch gilt, sagt der Stand. */
  answers?: DictationAnswer[]
}

/** Ein «Als eigene Aufgaben», solange es sich zurücknehmen lässt. */
export interface DictationStepSplit {
  /** Die Karte vor dem Trennen. */
  original: DictationCard
  /** Kennungen der daraus entstandenen Karten. */
  added: string[]
}

/** Eine schon übernommene Karte. */
export interface DictationCommitted {
  kind: DictationEntityKind
  id: string
  /**
   * Was sie zu den Einkaufsgängen ihres Diktats beiträgt (`errandsOf`), wenn die
   * übrigen Karten erst später übernommen werden: Orte einer Besorgung, Schritte
   * einer Aufgabe.
   */
  errand?: { sectionId: string; shops: DictationShopRef[]; steps: string[] }
}

export interface DictationRecord {
  key: 'open'
  version: 1
  /** Für `commit`. */
  dictationId: string
  /** Nur im selben Mandanten zeigen, sonst übergehen (nicht löschen). */
  workspaceId: string
  sections: DictationSection[]
  cards: DictationCard[]
  /** Getrennte Unteraufgaben, für «zusammenfassen» (auch nach einem Neuladen). */
  splits?: DictationStepSplit[]
  /** entryId → angelegt. */
  committed: Record<string, DictationCommitted>
  /**
   * Karten, die an `commit` gingen, ohne dass die Antwort ankam. Sie werden
   * vor jeder Neuprüfung zuerst nochmals gesendet (der Server liefert für
   * schon gespeicherte dasselbe Ergebnis); sonst erschienen sie als
   * Duplikat ihrer selbst.
   */
  pendingCommit: string[]
  /** «Verwerfen» mit 10 s Rückgängig. */
  discardedAt: string | null
  updatedAt: string
}

export interface DraftBackend {
  get(): Promise<unknown>
  put(record: DictationRecord): Promise<void>
  remove(): Promise<void>
  /**
   * Nur noch im Speicher dieses Tabs (IndexedDB verloren)? Dann sieht der Tab
   * nicht, was andere Tabs speichern.
   */
  degraded?(): boolean
}

/** So lange gilt «Rückgängig» nach dem Verwerfen, auch über ein Neuladen hinweg. */
export const DISCARD_UNDO_MS = 10_000

const DB_NAME = 'planner-dictation'
const DB_VERSION = 1
const STORE = 'records'
const RECORD_KEY = 'open'

// ── Form beim Laden ──────────────────────────────────────────────────────────

/**
 * Neue Felder sind abwärtsverträglich: Datensätze aus Stufe 1 (ohne
 * `parseIdSent`, ohne `QUEUED`) laden weiter; `migrateSection` ergänzt sie.
 *
 * Rückweg: Ein Stand aus Stufe 1 kennt `QUEUED` nicht und hält einen
 * Datensatz damit für kaputt. Ein Zurückrollen auf Stufe 1 ist deshalb nur
 * mit leerer Warteschlange sicher.
 */
const sectionSchema = z.object({
  sectionId: z.string().min(1),
  text: z.string(),
  parseId: z.string().nullable(),
  parseIdSent: z.boolean().optional(),
  dictatedAt: z.string().nullable(),
  state: z.enum(['DRAFT', 'QUEUED', 'PARSING', 'REVIEW']),
  lastError: z.object({ code: z.string().nullable(), message: z.string() }).nullable(),
  // Unlesbar: lieber keine Probe als ein verlorener Text.
  trace: z.array(dictationSampleWireCardSchema).optional().catch(undefined),
  flagged: z.object({ note: z.string().nullable() }).optional().catch(undefined),
})

/**
 * Ein gelesener Abschnitt in der Form von Stufe 2
 * (`docs/spec-diktat-geraete-stufe2.md`, B.2), in dieser Reihenfolge:
 *
 * 1. `PARSING` mit `lastError` (der ungewisse Zustand von Stufe 1 nach einem
 *    Netzfehler) wartet jetzt in der Warteschlange: `QUEUED` mit derselben
 *    `parseId`, schon gesendet.
 * 2. `PARSING` ohne Fehler: schon gesendet.
 * 3. `QUEUED` ohne `parseId` oder ohne `dictatedAt` (nur ein kaputter
 *    Datensatz): zurück ins Feld.
 * 4. sonst unverändert; fehlt `parseIdSent`, gilt `false`.
 */
export function migrateSection(raw: z.infer<typeof sectionSchema>): DictationSection {
  const base: DictationSection = {
    sectionId: raw.sectionId,
    text: raw.text,
    parseId: raw.parseId,
    parseIdSent: raw.parseIdSent ?? false,
    dictatedAt: raw.dictatedAt,
    state: raw.state,
    lastError: raw.lastError,
    ...(raw.trace ? { trace: raw.trace } : {}),
    ...(raw.flagged ? { flagged: raw.flagged } : {}),
  }
  if (raw.state === 'PARSING' && raw.lastError !== null) {
    return { ...base, state: 'QUEUED', parseIdSent: true }
  }
  if (raw.state === 'PARSING') return { ...base, parseIdSent: true }
  if (raw.state === 'QUEUED' && (raw.parseId === null || raw.dictatedAt === null)) {
    return { ...base, state: 'DRAFT', parseId: null, parseIdSent: false }
  }
  return base
}

const duplicateAckSchema = z.discriminatedUnion('source', [
  z.object({ source: z.literal('EXISTING'), entityId: z.string() }),
  z.object({ source: z.literal('IN_DICTATION'), firstEntryId: z.string() }),
])

const cardSchema = z.object({
  entryId: z.string().min(1),
  sectionId: z.string().min(1),
  draft: storedDictationDraftSchema,
  modelEntry: storedModelEntrySchema,
  previousDrafts: z.partialRecord(z.enum(DICTATION_DRAFT_KINDS), storedDictationDraftSchema),
  checked: z.boolean(),
  duplicateAck: duplicateAckSchema.nullable(),
  lostCheck: z.boolean(),
  lastError: z.object({ message: z.string(), path: z.string().nullable() }).nullable(),
  splitFrom: z.string().optional(),
  // Ältere Fassungen kennen das Feld nicht und lassen es weg; Unlesbares kostet
  // nur die hervorgehobene Antwort, nie die Karte.
  answers: z
    .array(
      z.object({
        id: z.string(),
        field: z.string(),
        value: z.string(),
        options: z.array(z.string()),
        set: z.record(z.string(), z.unknown()),
      }),
    )
    .optional()
    .catch(undefined),
})

const splitSchema = z.object({ original: cardSchema, added: z.array(z.string()) })

const recordSchema = z.object({
  key: z.literal(RECORD_KEY),
  version: z.literal(1),
  dictationId: z.string().min(1),
  workspaceId: z.string().min(1),
  sections: z.array(sectionSchema),
  /** Einzeln geprüft (siehe `parseRecord`). */
  cards: z.array(z.unknown()),
  splits: z.array(z.unknown()).optional(),
  committed: z.record(
    z.string(),
    z.object({
      kind: z.enum(DICTATION_ENTITY_KINDS),
      id: z.string(),
      errand: z
        .object({
          sectionId: z.string(),
          shops: z.array(dictationShopRefSchema),
          steps: z.array(z.string()),
        })
        .optional()
        .catch(undefined),
    }),
  ),
  // Später dazugekommen: ältere Datensätze haben das Feld nicht.
  pendingCommit: z.array(z.string()).default([]),
  discardedAt: z.string().nullable(),
  updatedAt: z.string(),
})

/**
 * Prüft einen gelesenen Datensatz. Ist die Hülle kaputt (anderer Schlüssel,
 * andere Version, fehlende Abschnitte), gilt der ganze Datensatz als kaputt.
 * Eine einzelne Karte, die nicht mehr in die Form passt, fällt dagegen allein
 * weg: Die Texte der Diktate und die übrigen Karten bleiben so erhalten.
 */
export function parseRecord(raw: unknown): DictationRecord | null {
  const envelope = recordSchema.safeParse(raw)
  if (!envelope.success) return null
  const cards: DictationCard[] = []
  for (const candidate of envelope.data.cards) {
    const card = cardSchema.safeParse(candidate)
    if (card.success) cards.push(card.data as DictationCard)
  }
  const sections = envelope.data.sections.map(migrateSection)
  const { splits, ...rest } = envelope.data
  const kept = (splits ?? []).flatMap((candidate) => {
    const split = splitSchema.safeParse(candidate)
    return split.success ? [split.data as DictationStepSplit] : []
  })
  return {
    ...rest,
    sections,
    cards,
    ...(kept.length > 0 ? { splits: kept } : {}),
  } as DictationRecord
}

/** Eine reine Kopie ohne Vue-Proxys (IndexedDB klont keine Proxys). */
function plainCopy(record: DictationRecord): DictationRecord {
  return JSON.parse(JSON.stringify(record)) as DictationRecord
}

// ── Ablagen ──────────────────────────────────────────────────────────────────

export function memoryBackend(): DraftBackend {
  let stored: DictationRecord | null = null
  return {
    get: async () => (stored ? plainCopy(stored) : undefined),
    put: async (record) => {
      stored = plainCopy(record)
    },
    remove: async () => {
      stored = null
    },
  }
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

export function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise<IDBDatabase | null>((resolve) => {
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB) {
        resolve(null)
        return
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        try {
          const db = request.result
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' })
        } catch {
          // Ohne Store scheitert die erste Transaktion; dann greift der Rückfall.
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
      // Ein anderer Tab hält eine ältere Version offen: lieber im Speicher weiter.
      request.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

/**
 * IndexedDB mit Rückfall. Scheitert ein Zugriff, wird die Verbindung einmal
 * neu geöffnet (iOS schliesst sie nach längerem Hintergrund: «Connection to
 * Indexed Database server lost»). Scheitert auch das, oder lässt sich
 * IndexedDB gar nicht öffnen, gilt für den Rest der Sitzung der Speicher im
 * Tab: Ein Hin und Her zwischen zwei Ablagen würde den Text in der jeweils
 * anderen verstecken.
 *
 * `open` ist für Tests austauschbar.
 */
export function indexedDbBackend(
  open: () => Promise<IDBDatabase | null> = openDatabase,
): DraftBackend {
  const fallback = memoryBackend()
  let database: Promise<IDBDatabase | null> | null = null
  /** Endgültig im Speicher, bis zum Neuladen. */
  let inMemory = false

  const db = (): Promise<IDBDatabase | null> => {
    if (inMemory) return Promise.resolve(null)
    database ??= open().then((handle) => {
      if (handle) {
        // Geschlossen oder von einer neueren Version verdrängt: beim nächsten
        // Zugriff neu öffnen.
        handle.onclose = () => {
          database = null
        }
        handle.onversionchange = () => {
          try {
            handle.close()
          } catch {
            // schon zu
          }
          database = null
        }
      } else {
        inMemory = true
      }
      return handle
    })
    return database
  }

  /** Ein Zugriff, bei verlorener Verbindung einmal mit neuer Verbindung. */
  async function attempt<T>(
    run: (handle: IDBDatabase) => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false }> {
    for (let round = 0; round < 2; round += 1) {
      const handle = await db()
      if (!handle) return { ok: false }
      try {
        return { ok: true, value: await run(handle) }
      } catch {
        database = null
      }
    }
    inMemory = true
    return { ok: false }
  }

  return {
    async get() {
      const read = await attempt((handle) => {
        const transaction = handle.transaction(STORE, 'readonly')
        return result(transaction.objectStore(STORE).get(RECORD_KEY))
      })
      return read.ok ? read.value : fallback.get()
    },
    async put(record) {
      const written = await attempt(async (handle) => {
        const transaction = handle.transaction(STORE, 'readwrite')
        transaction.objectStore(STORE).put(plainCopy(record))
        await done(transaction)
      })
      if (!written.ok) await fallback.put(record)
    },
    async remove() {
      await fallback.remove()
      await attempt(async (handle) => {
        const transaction = handle.transaction(STORE, 'readwrite')
        transaction.objectStore(STORE).delete(RECORD_KEY)
        await done(transaction)
      })
    },
    degraded: () => inMemory,
  }
}

// ── Speicher ─────────────────────────────────────────────────────────────────

export interface DictationStore {
  /**
   * Der offene Datensatz dieses Mandanten. `null` bei fehlendem, kaputtem
   * oder fremdem Datensatz (ein fremder bleibt liegen). Ein verworfener
   * Datensatz, dessen «Rückgängig» abgelaufen ist, wird dabei gelöscht.
   */
  load(workspaceId: string, now?: Date): Promise<DictationRecord | null>
  save(record: DictationRecord): Promise<void>
  remove(): Promise<void>
  /** Nur noch im Speicher dieses Tabs; was andere Tabs speichern, bleibt unsichtbar. */
  degraded(): boolean
}

export function createDictationStore(backend: DraftBackend = indexedDbBackend()): DictationStore {
  return {
    async load(workspaceId, now = new Date()) {
      let raw: unknown
      try {
        raw = await backend.get()
      } catch {
        return null
      }
      const record = parseRecord(raw)
      if (!record || record.workspaceId !== workspaceId) return null
      if (record.discardedAt !== null) {
        const discardedAt = Date.parse(record.discardedAt)
        if (Number.isNaN(discardedAt) || now.getTime() - discardedAt > DISCARD_UNDO_MS) {
          await backend.remove().catch(() => undefined)
          return null
        }
      }
      return record
    },
    async save(record) {
      try {
        await backend.put(record)
      } catch {
        // Der Rückfall der Ablage hat schon gegriffen; mehr geht nicht.
      }
    },
    async remove() {
      try {
        await backend.remove()
      } catch {
        // wie oben
      }
    },
    degraded: () => backend.degraded?.() ?? false,
  }
}

/**
 * Bittet den Browser, den Speicher nicht bei Platzmangel zu räumen. Still:
 * eine Ablehnung oder ein fehlendes `navigator.storage` ändert nichts.
 */
export async function requestPersistentStorage(): Promise<void> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.persist) return
    await navigator.storage.persist()
  } catch {
    // ohne Zusage weiter
  }
}

/**
 * Eine UUID v4. `crypto.randomUUID` gibt es nur in sicheren Kontexten; über
 * `http://` im Heimnetz fehlt es, `getRandomValues` aber nicht.
 */
export function newUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Ein leerer Datensatz für einen Mandanten. */
export function emptyRecord(workspaceId: string, now: Date = new Date()): DictationRecord {
  return {
    key: 'open',
    version: 1,
    dictationId: newUuid(),
    workspaceId,
    sections: [],
    cards: [],
    committed: {},
    pendingCommit: [],
    discardedAt: null,
    updatedAt: now.toISOString(),
  }
}
