import {
  answerCard,
  applyDraftEdit,
  chooseTarget as chooseChangeTarget,
  DICTATION_DEFAULT_DAILY_LIMIT,
  DICTATION_MAX_TEXT_CHARS,
  DICTATION_TARGETS_MAX_ENTRIES,
  editChangeValues,
  localDateOf,
  markSameTarget,
  reconcileReview,
  restoreChangeCard,
  setShipmentType,
  switchCardKind,
  validateChangeDraft,
  validateDraft,
  withLeftOut,
  type DictationAskId,
  type DictationChangeDraft,
  type DictationChangeOp,
  type DictationChangeValues,
  type DictationCommittableDraft,
  type DictationDuplicatesRequest,
  type DictationDuplicatesResponse,
  type DictationEntityKind,
  type DictationRecheckContext,
  type DictationShipmentKind,
  type DictationTargetsResponse,
  type DictationTaskDraft,
} from '@planner/shared'
import {
  computed,
  inject,
  onScopeDispose,
  provide,
  shallowRef,
  watch,
  type InjectionKey,
} from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import { ApiError } from '@/api/client'
import {
  fetchDictationVoiceToken,
  reportDictationVoiceUsage,
  useCheckDictationDuplicates,
  useCheckDictationTargets,
  useCommitDictation,
  useDictationStatus,
  useDictationVoiceStatus,
  useParseDictation,
  useShops,
  useTags,
  useUndoDictation,
} from '@/api/queries'
import { qk } from '@/api/queryKeys'
import { useDictationSamples } from '@/composables/useDictationSamples'
import { dictationSurfaceOpen, openDictation } from '@/composables/useDictationSurface'
import { dismissNotice, showNotice } from '@/composables/useNotices'
import { useDictationVoice, type DictationVoiceEngine } from '@/composables/useDictationVoice'
import { LIVE_RECONNECTED_EVENT } from '@/composables/useServerEvents'
import {
  createDictationStore,
  DISCARD_UNDO_MS,
  emptyRecord,
  newUuid,
  requestPersistentStorage,
  type DictationCard,
  type DictationRecord,
  type DictationSection,
  type DictationStepSplit,
} from '@/lib/dictation-drafts'
import {
  createDictationQueue,
  dictatedAtForSplit,
  draftSection as draftSectionOf,
  listedSections as listedSectionsOf,
  lockRunner,
  mergeTypedDrafts,
  nextQueuedSection,
  pendingSections as pendingSectionsOf,
  queueOutcomeNotice,
  sendSection,
  withTimeout,
  type DictationQueue,
  type LockManagerLike,
  type SendOutcome,
  type SendSectionDeps,
} from '@/lib/dictation-queue'
import { finishedSamples } from '@/lib/dictation-samples'
import {
  addRefusal,
  addToTask,
  addableTarget,
  canUndoSplit,
  losesDetails,
  splitSteps,
  splitToUndo,
  undoSplit,
} from '@/lib/dictation-steps'
import { TAGS_ENABLED } from '@/lib/features'
import {
  addTally,
  applyCommitResults,
  applyDuplicatesResponse,
  applyTargetsResponse,
  applyTemplateAnswer,
  clearPendingCommit,
  commitBatches,
  commitNotice,
  commitRequestOf,
  commitSurelyRejected,
  committedMap,
  draftPatch,
  duplicatesRequestOf,
  emptyTally,
  errandsOf,
  firstAttentionCard,
  isCommittableKind,
  isSendableKind,
  markPendingCommit,
  pendingCommitCards,
  pruneSections,
  sectionDayOf,
  sendableCards,
  shouldCloseRecord,
  targetsRequestOf,
  toggleCard,
  undoNotice,
  type CommitTally,
} from '@/lib/dictation-review'
import {
  appendVoiceFinal,
  insertTranscript,
  voiceMaxSecondsOf,
  voiceTargetFor,
  type InsertPoint,
  type VoiceTarget,
} from '@/lib/dictation-voice'
import { useSessionStore } from '@/stores/session'

/**
 * Der Zustand des Diktats: der offene Datensatz (Texte und Prüfliste), das
 * Aufteilen, die Neuprüfung und das Übernehmen (`docs/spec-diktat.md`, 5.2
 * bis 5.5), seit Stufe 2 mit Warteschlange
 * (`docs/spec-diktat-geraete-stufe2.md`, Teil B).
 *
 * Der Zustand lebt **einmal** im Modul: «Neu erfassen» (Fenster bzw. Seite),
 * Textfeld und Prüfliste sehen denselben Datensatz. Er wird immer als Ganzes ersetzt
 * (`shallowRef`), nie im Innern verändert; so landen keine Vue-Proxys in den
 * reinen Funktionen aus `/shared` oder in IndexedDB.
 *
 * Gesichert wird bei jeder Texteingabe (verzögert 500 ms), sofort bei jeder
 * Kartenänderung, beim Verbergen der Seite und bei `pagehide`.
 *
 * Die Warteschlange (Läufer) baut nur `provideDictation()`, einmal, in der
 * `AppShell`: Sie sendet wartende Texte unabhängig davon, ob eine Oberfläche
 * des Diktats offen ist.
 */

const TEXT_SAVE_DELAY_MS = 500
const DUPLICATES_BATCH = 60
const COMMIT_BATCH = 100
const NO_SIGNAL_REVIEW = 'Kein Empfang. Deine Prüfliste bleibt gespeichert.'

const store = createDictationStore()
const record = shallowRef<DictationRecord | null>(null)
/** Der Mandant, für den `record` geladen ist. */
let loadedFor: string | null = null
let loading: Promise<void> | null = null
let saveChain: Promise<void> = Promise.resolve()
let textTimer: ReturnType<typeof setTimeout> | null = null
let discardTimer: ReturnType<typeof setTimeout> | null = null
let listenersInstalled = false
let persistenceRequested = false
/** Laufende Anfragen je `parseId` in diesem Tab (reaktiv für die Anzeige). */
const inflight = shallowRef<ReadonlySet<string>>(new Set())
/** `navigator.onLine`, nachgeführt über `online` und `offline`. */
const online = shallowRef(typeof navigator === 'undefined' ? true : navigator.onLine !== false)
/** Der Läufer der Warteschlange, gebaut von `provideDictation()`. */
let queue: DictationQueue | null = null

/** Abschnitte, auf deren Aufteilen die Oberfläche sichtbar wartet. */
const awaiting = shallowRef<ReadonlySet<string>>(new Set())
const committing = shallowRef(false)
const commitError = shallowRef<string | null>(null)
/** Die Karte, die nach dem Übernehmen offen sein soll (Sprungziel). */
const focusCardId = shallowRef<string | null>(null)
/**
 * Die Karte, auf die der Fokus soll, weil der gedrückte Knopf mit seiner Karte
 * verschwindet (trennen, zusammenfassen, neue Aufgabe). Die Prüfliste setzt sie zurück.
 */
const landingCardId = shallowRef<string | null>(null)
/** Karten, für die «Zu ‹…› hinzufügen» gerade den Stand der Aufgabe holt. */
const adding = shallowRef<ReadonlySet<string>>(new Set())

/**
 * Stehende Hinweise «3 eigene Aufgaben · Rückgängig» und ihr Trennen. Sobald
 * es sich nicht mehr zurücknehmen lässt (zusammengefasst, übernommen,
 * verworfen), geht der Hinweis.
 */
const splitNotices = new Map<number, DictationStepSplit>()
watch(record, () => {
  const latest = visible()
  for (const [id, split] of splitNotices) {
    if (latest && canUndoSplit(latest, split)) continue
    splitNotices.delete(id)
    dismissNotice(id)
  }
})

// ── Mikrofon (`docs/spec-diktat-stimme.md`, 6.2) ─────────────────────────────

/**
 * Eine Aufnahme pro Seite: Es gibt mehrere Felder (Hauptfeld, wartende
 * Texte, «+ Noch etwas erfassen»), aufnehmen darf nur eines.
 */
const voiceTarget = shallowRef<VoiceTarget | null>(null)
/**
 * Unter welchem Feld der Hinweis der Aufnahme steht. `created`: Der
 * Abschnitt existierte (dann gehört der Hinweis nie zu einem leeren Feld,
 * auch wenn der Abschnitt inzwischen aufgeteilt oder verworfen ist).
 */
const voiceNoticeFor = shallowRef<{ sectionId: string; created: boolean } | null>(null)
/** Cursor hinter dem zuletzt eingefügten Text (Fokus nach dem Stopp). */
const voiceLastCaret = shallowRef<{ sectionId: string; caret: number } | null>(null)
/** Die Aufnahme des Läufers (`provideDictation`), einmal pro Seite. */
let voiceEngine: DictationVoiceEngine | null = null
/** Zuletzt bekannt: Mikrofon eingerichtet (für einen Start ohne Empfang). */
const VOICE_ENABLED_KEY = 'planner.dictation.voiceEnabled'

function readVoiceEnabled(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(VOICE_ENABLED_KEY) === '1'
  } catch {
    return false
  }
}

function writeVoiceEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return
    if (enabled) localStorage.setItem(VOICE_ENABLED_KEY, '1')
    else localStorage.removeItem(VOICE_ENABLED_KEY)
  } catch {
    // Speicher gesperrt (privater Modus): dann eben ohne
  }
}

// ── Speichern ────────────────────────────────────────────────────────────────

function persistNow(): Promise<void> {
  if (textTimer) {
    clearTimeout(textTimer)
    textTimer = null
  }
  saveChain = saveChain.then(async () => {
    const current = record.value
    if (current) await store.save(current)
  })
  return saveChain
}

function persistSoon(): void {
  if (textTimer) clearTimeout(textTimer)
  textTimer = setTimeout(() => {
    textTimer = null
    void persistNow()
  }, TEXT_SAVE_DELAY_MS)
}

function setRecord(next: DictationRecord, when: 'now' | 'soon' = 'now'): void {
  record.value = { ...next, updatedAt: new Date().toISOString() }
  if (when === 'now') void persistNow()
  else persistSoon()
}

async function removeRecord(): Promise<void> {
  if (textTimer) {
    clearTimeout(textTimer)
    textTimer = null
  }
  if (discardTimer) {
    clearTimeout(discardTimer)
    discardTimer = null
  }
  record.value = null
  commitError.value = null
  saveChain = saveChain.then(() => store.remove())
  await saveChain
}

function installListeners(): void {
  if (listenersInstalled || typeof window === 'undefined') return
  listenersInstalled = true
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void persistNow()
  })
  window.addEventListener('pagehide', () => void persistNow())
  window.addEventListener('online', () => {
    online.value = true
  })
  window.addEventListener('offline', () => {
    online.value = false
  })
}

function markInflight(parseId: string, on: boolean): void {
  const next = new Set(inflight.value)
  if (on) next.add(parseId)
  else next.delete(parseId)
  inflight.value = next
}

function addAwaiting(sectionId: string): void {
  if (awaiting.value.has(sectionId)) return
  awaiting.value = new Set([...awaiting.value, sectionId])
}

function dropAwaiting(sectionId: string): void {
  if (!awaiting.value.has(sectionId)) return
  const rest = new Set(awaiting.value)
  rest.delete(sectionId)
  awaiting.value = rest
}

/** Nach dem Verwerfen: in 10 s endgültig löschen, ausser es wurde rückgängig gemacht. */
function scheduleDiscard(discardedAt: string): void {
  if (discardTimer) clearTimeout(discardTimer)
  const wait = Math.max(0, Date.parse(discardedAt) + DISCARD_UNDO_MS - Date.now())
  discardTimer = setTimeout(() => {
    discardTimer = null
    if (record.value?.discardedAt === discardedAt) void removeRecord()
  }, wait)
}

async function loadFor(workspaceId: string | null): Promise<void> {
  if (workspaceId === loadedFor) return loading ?? undefined
  loadedFor = workspaceId
  if (textTimer) await persistNow()
  record.value = null
  if (!workspaceId) return
  loading = (async () => {
    const loaded = await store.load(workspaceId)
    if (loadedFor !== workspaceId) return
    const typed = record.value
    if (!typed) {
      record.value = loaded
      if (loaded?.discardedAt) scheduleDiscard(loaded.discardedAt)
      return
    }
    // Schon getippt, bevor das Laden fertig war: nichts überschreiben, anhängen.
    if (loaded && loaded.discardedAt === null) {
      const known = new Set(loaded.sections.map((section) => section.sectionId))
      record.value = {
        ...loaded,
        sections: [
          ...loaded.sections,
          ...typed.sections.filter((section) => !known.has(section.sectionId)),
        ],
      }
      void persistNow()
    }
  })()
  await loading
  loading = null
  // App-Start oder anderer Mandant: Wartendes jetzt senden.
  if (loadedFor === workspaceId) queue?.kick('START')
}

// ── Hilfen ───────────────────────────────────────────────────────────────────

function visible(): DictationRecord | null {
  const current = record.value
  return current && current.discardedAt === null ? current : null
}

function updateSection(
  sectionId: string,
  change: (section: DictationSection) => DictationSection,
): void {
  const current = visible()
  if (!current) return
  setRecord({
    ...current,
    sections: current.sections.map((section) =>
      section.sectionId === sectionId ? change(section) : section,
    ),
  })
}

/** Wiederholungen im Diktat und Haken neu abgleichen (nach jeder Kartenänderung). */
function reconciled(current: DictationRecord): DictationRecord {
  return {
    ...current,
    cards: markSameTarget(reconcileReview(current.cards, committedMap(current))),
  }
}

function updateCard(
  entryId: string,
  change: (card: DictationCard) => DictationCard,
  options: { reconcile?: boolean } = {},
): void {
  const current = visible()
  if (!current) return
  // Eine alte Meldung zum Übernehmen passt nach einer Änderung nicht mehr.
  commitError.value = null
  let next: DictationRecord = {
    ...current,
    cards: current.cards.map((card) => (card.entryId === entryId ? change(card) : card)),
  }
  if (options.reconcile) next = reconciled(next)
  setRecord(next)
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    out.push(items.slice(index, index + size))
  }
  return out
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** `navigator.locks`, falls vorhanden (nicht über `http://` im Heimnetz). */
function navigatorLocks(): LockManagerLike | null {
  if (typeof navigator === 'undefined') return null
  const locks = (navigator as { locks?: unknown }).locks
  return locks ? (locks as LockManagerLike) : null
}

// ── Der Baustein ─────────────────────────────────────────────────────────────

/**
 * Der Baustein des Diktats. Mit `runner` (nur über `provideDictation()`)
 * baut er zusätzlich, einmal, den Läufer der Warteschlange samt Auslösern.
 */
export function useDictation(options: { runner?: boolean } = {}) {
  const session = useSessionStore()
  const status = useDictationStatus()
  const parseMutation = useParseDictation()
  const duplicatesMutation = useCheckDictationDuplicates()
  const targetsMutation = useCheckDictationTargets()
  const commitMutation = useCommitDictation()
  const undoMutation = useUndoDictation()
  const samples = useDictationSamples({ runner: options.runner })
  const shops = useShops()
  const tags = useTags()

  const current = computed(() => {
    const value = record.value
    return value && value.discardedAt === null ? value : null
  })
  const cards = computed(() => current.value?.cards ?? [])
  const hasCards = computed(() => cards.value.length > 0)
  /** Ein gespeicherter Text, der noch nicht aufgeteilt ist oder gerade wird. */
  const hasText = computed(
    () =>
      current.value?.sections.some(
        (section) => section.state !== 'REVIEW' && section.text.trim() !== '',
      ) ?? false,
  )
  /** Der Text im Feld (höchstens ein `DRAFT`). */
  const draftSection = computed(() => draftSectionOf(current.value))
  /** Wartende und laufende Texte, in der Reihenfolge des Diktierens. */
  const pendingSections = computed(() => pendingSectionsOf(current.value))
  /**
   * Die Liste über dem Feld: wartende und laufende Texte, dazu ein im
   * Hintergrund zurückgekehrter Text, solange im Feld ein anderer steht.
   */
  const listedSections = computed(() => listedSectionsOf(current.value))
  /**
   * «Neu aufteilen» ist gesperrt, solange Text im Feld steht oder gerade
   * aufgeteilt wird; wartende Texte sperren nicht.
   */
  const resplitBlocked = computed(
    () =>
      current.value?.sections.some(
        (section) =>
          section.state === 'PARSING' || (section.state === 'DRAFT' && section.text.trim() !== ''),
      ) ?? false,
  )
  const dailyLimit = computed(() => status.data.value?.dailyLimit ?? DICTATION_DEFAULT_DAILY_LIMIT)

  // ── Warteschlange ───────────────────────────────────────────────────────

  const sendDeps: SendSectionDeps = {
    current: visible,
    update: (next) => setRecord(next),
    persist: persistNow,
    async loadStored() {
      // Erst die eigenen offenen Sicherungen, sonst läse der Abgleich einen
      // älteren eigenen Stand.
      await saveChain
      const workspaceId = loadedFor
      // Nur noch im Speicher dieses Tabs: Andere Tabs sind unsichtbar, ein
      // «nichts gespeichert» hiesse dann nichts.
      if (!workspaceId || store.degraded()) return undefined
      return store.load(workspaceId)
    },
    adoptStored(stored) {
      // Ein anderer Tab hat den Text bearbeitet, entfernt, verworfen oder
      // übernommen: sein gespeicherter Stand gilt. Zurückgeschrieben wird nur,
      // wenn hier im Feld noch Getipptes dazukommt.
      const workspaceId = loadedFor
      if (!workspaceId) return
      const own = stored && stored.workspaceId === workspaceId ? stored : null
      const merged = mergeTypedDrafts(own, record.value, () => emptyRecord(workspaceId))
      if (merged.changed && merged.record) {
        setRecord(merged.record)
        return
      }
      if (textTimer) {
        clearTimeout(textTimer)
        textTimer = null
      }
      // Ein dort verworfener Stand bleibt hier unsichtbar; löschen (oder
      // zurückholen) tut der Tab, der verworfen hat.
      record.value = merged.record
    },
    parse: (request) =>
      withTimeout((signal) => parseMutation.mutateAsync({ body: request, signal })),
    newId: newUuid,
    now: () => new Date(),
    dailyLimit: () => dailyLimit.value,
    isInflight: (parseId) => inflight.value.has(parseId),
    markInflight,
    stillAwaited: (sectionId) => awaiting.value.has(sectionId),
    sleep,
  }

  /**
   * Senden über die Warteschlange. Im Vordergrund wartet die Oberfläche
   * sichtbar («Wird aufgeteilt …» mit «Abbrechen»).
   */
  async function sendQueued(
    sectionId: string,
    sendOptions: { foreground: boolean },
  ): Promise<SendOutcome> {
    if (sendOptions.foreground) addAwaiting(sectionId)
    try {
      const outcome = await sendSection(sendDeps, sectionId, sendOptions)
      if (outcome.kind === 'LEFT_QUEUE' && outcome.after?.state === 'REVIEW') {
        commitError.value = null
        if (outcome.response?.truncated) {
          showNotice(
            'Text aufgeteilt',
            'Höchstens 30 Karten pro Text; der Rest fiel weg. Bitte den Rest neu erfassen.',
          )
        }
      }
      return outcome
    } finally {
      dropAwaiting(sectionId)
    }
  }

  /**
   * Das Ende eines Wartens melden, wenn keine Oberfläche offen ist. Bei
   * offener Oberfläche ändert sich die Anzeige an Ort und Stelle. Nichts
   * öffnet sich von selbst.
   */
  function reportOutcome(outcome: SendOutcome): void {
    const notice = queueOutcomeNotice(outcome)
    if (!notice || dictationSurfaceOpen.value) return
    showNotice(notice.title, notice.body, {
      label: notice.action === 'REVIEW' ? 'Prüfen' : 'Ansehen',
      run: openDictation,
    })
  }

  /** Läufer und Auslöser, einmal; Abbau mit dem Gültigkeitsbereich (Abmelden). */
  function startRunner(): void {
    if (queue || typeof window === 'undefined') return
    const created = createDictationQueue({
      next: (skip) => nextQueuedSection(visible(), inflight.value, skip),
      send: sendQueued,
      isOnline: () => online.value,
      withLock: lockRunner(navigatorLocks()),
      setTimer: (run, ms) => setTimeout(run, ms),
      clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      onOutcome: reportOutcome,
      // Ein vorgemerktes sichtbares Warten, das nicht zum Senden kam (ohne
      // Netz, Fehlversuch davor), zeigt jetzt den Stand in der Warteschlange.
      onIdle: () => {
        if (awaiting.value.size > 0) awaiting.value = new Set()
      },
    })
    queue = created

    const onOnline = () => {
      online.value = true
      created.kick('ONLINE')
    }
    const onReconnected = () => created.kick('RECONNECTED')
    const onVisibility = () => {
      if (document.visibilityState === 'visible') created.kick('VISIBLE')
    }
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) created.kick('VISIBLE')
    }
    window.addEventListener('online', onOnline)
    window.addEventListener(LIVE_RECONNECTED_EVENT, onReconnected)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pageshow', onPageShow)

    onScopeDispose(() => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener(LIVE_RECONNECTED_EVENT, onReconnected)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pageshow', onPageShow)
      created.stop()
      if (queue === created) queue = null
      // Eine Schleife bei «besetzt» fragt sonst nach dem Abmelden weiter nach.
      awaiting.value = new Set()
    })
  }

  // Erst der Läufer, dann das Laden: `loadFor` stösst ihn danach an (START).
  installListeners()
  if (options.runner) startRunner()
  watch(
    () => session.user?.workspaceId ?? null,
    (workspaceId) => void loadFor(workspaceId),
    { immediate: true },
  )
  // Abmelden oder anderer Mandant: eine laufende Aufnahme samt Text verwerfen.
  if (options.runner) {
    watch(
      () => session.user?.workspaceId ?? null,
      () => voiceEngine?.cancel(),
    )
  }
  // Schon geladen (etwa nach erneutem Anmelden im selben Mandanten): `loadFor`
  // lädt nicht nochmals und stösst deshalb nicht an.
  if (options.runner && loadedFor !== null && loading === null) queue?.kick('START')

  const today = () => localDateOf(new Date())
  const shopList = () => shops.data.value ?? []
  const editContext = () => ({ today: today(), shops: shopList() })
  /** Schritte, die beim Übernehmen ein Einkaufsgang werden, je Karte. */
  const errands = computed(() =>
    current.value ? errandsOf(current.value, shopList()) : new Map<string, never[]>(),
  )
  const leftOutContext = () => ({ today: today(), tagsVisible: TAGS_ENABLED })

  /**
   * Läden und Tags für die Neuprüfung. Ohne geladene Listen keine Neuprüfung:
   * sonst gälten alle Läden als gelöscht und alle Tags fielen weg.
   */
  async function recheckContext(
    fresh: boolean,
  ): Promise<Omit<DictationRecheckContext, 'duplicateCheck'> | null> {
    if (fresh || !shops.data.value || !tags.data.value) {
      await Promise.allSettled([shops.refetch(), tags.refetch()])
    }
    const shopData = shops.data.value
    const tagData = tags.data.value
    if (!shopData || !tagData) return null
    return { today: today(), shops: shopData, tagIds: tagData.map((tag) => tag.id) }
  }

  // ── Aufbewahren (`docs/entwurf-mehrteilige-aufgaben.md`, 9) ─────────────

  /**
   * Texte, die mit diesem Schritt aus der Prüfliste fallen, im Hintergrund
   * melden. Darf den Schritt nie aufhalten: kein Warten, kein Fehler nach
   * aussen. Liefert die gemeldeten `parseId` (für «Rückgängig»).
   */
  function keepSamples(
    from: DictationRecord,
    to: DictationRecord | null,
    how: { flaggedOnly?: boolean; delayMs?: number } = {},
  ): string[] {
    try {
      const flaggedOnly = how.flaggedOnly === true || samples.switchedOff()
      const requests = finishedSamples(from, to, { flaggedOnly })
      samples.keep(requests, how.delayMs)
      return requests.map((request) => request.parseId)
    } catch {
      return []
    }
  }

  /** «Schlecht erkannt – aufbewahren»: gilt für diesen Text, auch bei ausgeschaltetem Schalter. */
  function flagSection(sectionId: string, flagged: { note: string | null } | null): void {
    updateSection(sectionId, ({ flagged: _before, ...section }) => {
      void _before
      return flagged ? { ...section, flagged } : section
    })
  }

  // ── Text und Aufteilen ──────────────────────────────────────────────────

  /** Text eines Abschnitts setzen; legt Datensatz und Abschnitt bei Bedarf an. */
  function setText(sectionId: string | null, text: string): void {
    const workspaceId = session.user?.workspaceId
    if (!workspaceId) return
    let base = visible()
    if (!base) {
      if (text === '') return
      if (record.value?.discardedAt) {
        // Neues Diktat während des «Rückgängig»: das Verworfene ist dann weg.
        if (discardTimer) clearTimeout(discardTimer)
        discardTimer = null
      }
      base = emptyRecord(workspaceId)
      if (!persistenceRequested) {
        persistenceRequested = true
        void requestPersistentStorage()
      }
    }
    const existing = base.sections.find((section) => section.sectionId === sectionId)
    if (existing && existing.state !== 'DRAFT') return
    const sections = existing
      ? base.sections.map((section) =>
          section.sectionId === sectionId ? { ...section, text } : section,
        )
      : [
          ...base.sections,
          {
            sectionId: sectionId ?? newUuid(),
            text,
            parseId: null,
            parseIdSent: false,
            dictatedAt: null,
            state: 'DRAFT' as const,
            lastError: null,
          },
        ]
    setRecord({ ...base, sections }, 'soon')
  }

  // ── Mikrofon ────────────────────────────────────────────────────────────

  const voice = createVoice(options.runner === true, setText)

  /**
   * «Aufteilen», «Nochmals versuchen» nach einem gemeldeten Fehler und
   * «Nochmals aufteilen»: Der Text kommt mit neuer, sofort gespeicherter
   * `parseId` in die Warteschlange; der Läufer sendet der Reihe nach. So gibt
   * es nie zwei Anfragen gleichzeitig, und ein neues Diktat überholt kein
   * älteres wartendes. Der Zeitpunkt des ersten Absendens bleibt («morgen»
   * bleibt der Tag, an dem gesprochen wurde), ausser er ist zu alt.
   *
   * Mit Netz wartet die Oberfläche sichtbar («Wird aufgeteilt …»); ohne Netz
   * zeigt der Abschnitt «Wird aufgeteilt, sobald du wieder Empfang hast».
   */
  async function split(sectionId: string): Promise<void> {
    const current = visible()
    const section = current?.sections.find((s) => s.sectionId === sectionId)
    if (!section || section.state !== 'DRAFT') return
    const text = section.text.trim()
    if (!text || text.length > DICTATION_MAX_TEXT_CHARS) return
    const queued: DictationSection = {
      ...section,
      state: 'QUEUED',
      parseId: newUuid(),
      parseIdSent: false,
      dictatedAt: dictatedAtForSplit(section, new Date()),
      lastError: null,
    }
    // Sichtbar warten nur, wenn der Text gleich an der Reihe ist. Wartet er
    // hinter älteren, zeigt er «Wird gleich aufgeteilt …», und das Feld
    // bleibt für den nächsten Text frei.
    const first =
      queue !== null &&
      !queue.running &&
      pendingSectionsOf(current).every((other) => other.sectionId === sectionId)
    const foreground = online.value && first
    if (foreground) addAwaiting(sectionId)
    updateSection(sectionId, () => queued)
    // Die neue parseId steht im Speicher, bevor sie je hinausgeht.
    await persistNow()
    if (queue) queue.kick('SPLIT', foreground ? sectionId : undefined)
    else dropAwaiting(sectionId)
  }

  /**
   * «Jetzt versuchen» an einem wartenden Text: startet die Warteschlange
   * sofort, auch wenn der Browser «offline» meldet. Der angetippte Text
   * wartet sichtbar, sobald er an der Reihe ist.
   */
  function tryNow(sectionId: string): void {
    queue?.kick('MANUAL', sectionId)
  }

  /**
   * «Bearbeiten» an einem wartenden Text: zurück ins Feld, die `parseId` ist
   * frei, der Zeitpunkt bleibt. Unter derselben `parseId` darf kein anderer
   * Text hinausgehen (der Server lieferte das Ergebnis des alten). Ob schon
   * gesendet wurde (`parseIdSent`), fragt die Oberfläche vorher selbst.
   *
   * Höchstens ein Text steht im Feld: Steht dort schon einer, `BLOCKED`; ein
   * leeres Feld fällt weg.
   */
  function editQueued(sectionId: string): 'OK' | 'BLOCKED' {
    const current = visible()
    const section = current?.sections.find((s) => s.sectionId === sectionId)
    if (!current || !section || section.state !== 'QUEUED') return 'OK'
    const others = current.sections.filter((s) => s.state === 'DRAFT' && s.sectionId !== sectionId)
    if (others.some((s) => s.text.trim() !== '')) return 'BLOCKED'
    const empty = new Set(others.map((s) => s.sectionId))
    setRecord({
      ...current,
      sections: current.sections
        .filter((s) => !empty.has(s.sectionId))
        .map((s) =>
          s.sectionId === sectionId
            ? {
                ...s,
                state: 'DRAFT' as const,
                parseId: null,
                parseIdSent: false,
                lastError: null,
              }
            : s,
        ),
    })
    return 'OK'
  }

  /**
   * «Abbrechen» beendet nur das sichtbare Warten; die Anfrage läuft weiter,
   * und ihr Ergebnis meldet sich, wenn es ankommt.
   */
  function stopWaiting(sectionId: string): void {
    dropAwaiting(sectionId)
    // Noch nicht gesendet: auch später nicht mehr sichtbar warten.
    queue?.clearForeground(sectionId)
  }

  /**
   * Einen noch nicht aufgeteilten Text entfernen: im Feld oder wartend, nicht
   * während er gesendet wird (die Antwort ist unterwegs).
   */
  function removeSection(sectionId: string): void {
    const current = visible()
    if (!current) return
    if (voiceTarget.value?.sectionId === sectionId) voice.cancel()
    const next = {
      ...current,
      sections: current.sections.filter(
        (section) =>
          section.sectionId !== sectionId ||
          (section.state !== 'DRAFT' && section.state !== 'QUEUED'),
      ),
    }
    if (next.sections.length === current.sections.length) return
    if (next.cards.length === 0 && shouldCloseRecord(next)) void removeRecord()
    else setRecord(next)
  }

  /**
   * «Neu aufteilen»: Die Karten dieses Diktats fallen weg, sein Text wird
   * wieder bearbeitbar. Gesperrt, solange Text im Feld steht oder gerade
   * aufgeteilt wird; ein leeres Feld fällt weg, wartende Texte bleiben.
   */
  function resplit(sectionId: string): boolean {
    const current = visible()
    if (!current || resplitBlocked.value) return false
    const next = reconciled({
      ...current,
      sections: current.sections
        .filter((section) => section.state !== 'DRAFT')
        .map((section) =>
          section.sectionId === sectionId
            ? {
                ...section,
                trace: undefined,
                flagged: undefined,
                state: 'DRAFT' as const,
                parseId: null,
                parseIdSent: false,
                lastError: null,
              }
            : section,
        ),
      cards: current.cards.filter((card) => card.sectionId !== sectionId),
    })
    // Der Durchgang geht weiter; aufbewahrt wird nur, was ausdrücklich gemeldet ist.
    keepSamples(current, next, { flaggedOnly: true })
    setRecord(next)
    return true
  }

  // ── Karten ──────────────────────────────────────────────────────────────

  function toggle(entryId: string): void {
    updateCard(entryId, toggleCard)
  }

  /** Hinweiskarte ausblenden. */
  function hide(entryId: string): void {
    const current = visible()
    if (!current) return
    const next = pruneSections(
      reconciled({ ...current, cards: current.cards.filter((card) => card.entryId !== entryId) }),
    )
    const closing = next.cards.length === 0 && shouldCloseRecord(next)
    keepSamples(current, closing ? null : next)
    if (closing) void removeRecord()
    else setRecord(next)
  }

  function edit<D extends DictationCommittableDraft>(
    entryId: string,
    patch: Partial<Omit<D, 'kind' | 'flags' | 'hints' | 'duplicate' | 'fragment'>>,
  ): void {
    const title = templateTitle(entryId)
    updateCard(
      entryId,
      (card) => {
        if (!isCommittableKind(card.draft.kind)) return card
        const draft = applyDraftEdit(card.draft as D, patch, editContext())
        return { ...card, draft, lastError: null }
      },
      { reconcile: true },
    )
    void checkTemplate(entryId, title)
  }

  /** Der Titel, zu dem eine Vorlage passen könnte: nur bei einer Aufgabe ohne eigene Schritte. */
  function templateTitle(entryId: string): string | null {
    const draft = visible()?.cards.find((card) => card.entryId === entryId)?.draft
    return draft?.kind === 'TASK' && draft.steps.length === 0 ? draft.title : null
  }

  /**
   * Nach einem neuen Titel (oder ohne den letzten Schritt) still nachsehen, ob eine Vorlage passt. Ohne Empfang
   * geschieht nichts, und während des Übernehmens darf sich keine mehr einschalten.
   */
  async function checkTemplate(entryId: string, before: string | null): Promise<void> {
    const title = templateTitle(entryId)
    if (!title?.trim() || title === before || !online.value) return
    const request = duplicatesRequestOf(cards.value.filter((card) => card.entryId === entryId))
    if (!request) return
    const response = await duplicatesMutation.mutateAsync(request).catch(() => null)
    const latest = visible()
    const [answer] = response?.results ?? []
    if (!answer || !latest || committing.value) return
    const next = applyTemplateAnswer(latest, request.entries[0]!, answer)
    if (next !== latest) setRecord(next)
  }

  /** Der Schalter «Vorlage ‹…› verwenden». */
  function useTemplate(entryId: string, use: boolean): void {
    updateCard(entryId, (card) => {
      if (card.draft.kind !== 'TASK' || !card.draft.template) return card
      const template = { ...card.draft.template, use }
      const draft = applyDraftEdit<DictationTaskDraft>(card.draft, { template }, editContext())
      return { ...card, draft, lastError: null }
    })
  }

  /** Titel einer Karte ohne Art (dort gibt es nichts anderes zu bearbeiten). */
  function editUntypedTitle(entryId: string, title: string): void {
    updateCard(
      entryId,
      (card) =>
        card.draft.kind === 'UNTYPED'
          ? { ...card, draft: validateDraft({ ...card.draft, title }), lastError: null }
          : card,
      { reconcile: true },
    )
  }

  /**
   * Rückgabe aus einem Details-Dialog im Entwurfsmodus. Geändert gilt, was
   * sich gegenüber dem Stand beim Öffnen (`opened`) geändert hat; so nimmt
   * der Dialog eine Neuprüfung im Hintergrund (etwa «neuer Laden» → besteht
   * jetzt) nicht zurück.
   */
  function adopt(
    entryId: string,
    draft: DictationCommittableDraft,
    opened?: DictationCommittableDraft,
  ): void {
    const title = templateTitle(entryId)
    updateCard(
      entryId,
      (card) => {
        if (card.draft.kind !== draft.kind) return card
        const before = card.draft as DictationCommittableDraft
        const base = opened && opened.kind === draft.kind ? opened : before
        const patch = draftPatch(base, draft)
        if (Object.keys(patch).length === 0) return card
        return { ...card, draft: applyDraftEdit(before, patch, editContext()), lastError: null }
      },
      { reconcile: true },
    )
    void checkTemplate(entryId, title)
  }

  // ── Änderungskarten (`docs/spec-diktat-aendern.md`, 10) ─────────────────

  /** Einen Kandidaten wählen: «Eintrag wählen» fällt, «nachher» erscheint. */
  function chooseTarget(entryId: string, entityId: string): void {
    updateCard(
      entryId,
      (card) => {
        if (card.draft.kind !== 'CHANGE') return card
        const draft = chooseChangeTarget(card.draft, entityId, editContext())
        return { ...card, draft, checked: true, lostCheck: false, lastError: null }
      },
      { reconcile: true },
    )
  }

  /**
   * Neue Werte einer Änderungskarte bearbeiten: explizite Werte, eine
   * Verschiebung wird vorher konkret; ein Wert gleich «vorher» fällt weg, wenn
   * das nichts ändert.
   */
  function editChange(entryId: string, patch: Partial<DictationChangeValues>): void {
    updateCard(
      entryId,
      (card) => {
        if (card.draft.kind !== 'CHANGE') return card
        const changes = editChangeValues(card.draft, patch)
        const flags = card.draft.flags.filter(
          (flag) =>
            !(Object.keys(patch) as string[]).includes(flag.field) &&
            flag.code !== 'TARGET_CHANGED',
        )
        // «Zweimal genannt …» beschreibt die gesagten Unteraufgaben, nicht die bearbeiteten.
        const hints =
          'steps' in patch
            ? card.draft.hints.filter((hint) => hint.code !== 'STEPS_REPEATED')
            : card.draft.hints
        let next: DictationChangeDraft = { ...card.draft, changes, flags, hints }
        // «Kommt nicht mit (Frist …)» gilt, bis genau das hier eingetragen ist.
        const task = card.previousDrafts.TASK
        if (task?.kind === 'TASK') {
          next = withLeftOut(next, task, card.modelEntry, leftOutContext())
        }
        return { ...card, draft: validateChangeDraft(next, editContext()), lastError: null }
      },
      { reconcile: true },
    )
  }

  /** Was die Änderungskarte tun soll: ändern, erledigt, löschen. */
  function setChangeOp(entryId: string, op: DictationChangeOp): void {
    updateCard(
      entryId,
      (card) => {
        if (card.draft.kind !== 'CHANGE' || card.draft.op === op) return card
        const flags = card.draft.flags.filter((flag) => flag.field !== 'op')
        const draft = validateChangeDraft({ ...card.draft, op, flags }, editContext())
        return { ...card, draft, lastError: null }
      },
      { reconcile: true },
    )
  }

  /** «Zurück zur Änderung», nachdem die Karte «stattdessen neu angelegt» werden sollte. */
  function restoreChange(entryId: string): void {
    updateCard(
      entryId,
      (card) => ({
        ...restoreChangeCard(card, { ...editContext(), ...leftOutContext() }),
        lostCheck: false,
        lastError: null,
      }),
      { reconcile: true },
    )
    landingCardId.value = entryId
    void recheckTargets([entryId], false)
  }

  function switchKind(entryId: string, toKind: DictationEntityKind): void {
    const before = visible()
    updateCard(
      entryId,
      (card) => {
        if (card.draft.kind === toKind || card.draft.kind === 'CHANGE_NOTICE') return card
        const switched = switchCardKind(card, toKind, {
          // «morgen» einer Karte ohne Art meint den Tag ihres Diktats; die
          // Neuprüfung danach markiert Vergangenes gegen heute.
          today: before ? sectionDayOf(before, card.sectionId, today()) : today(),
          shops: shopList(),
          tags: tags.data.value ?? [],
        })
        return { ...switched, lastError: null }
      },
      { reconcile: true },
    )
    // Die neue Art kann ein Duplikat sein; still im Hintergrund prüfen.
    void recheck([entryId], false)
  }

  /**
   * Eine Rückfrage der Karte beantworten (`docs/entwurf-rueckfragen.md`, Stufe
   * 1). Geht ohne Empfang; was nicht (mehr) angeboten ist, ändert nichts.
   */
  function answer(entryId: string, id: DictationAskId, value: string): void {
    const current = visible()
    if (!current || committing.value || current.pendingCommit.includes(entryId)) return
    updateCard(
      entryId,
      (card) => {
        const next = answerCard(card, id, value, {
          now: new Date(),
          shops: shopList(),
          tags: tags.data.value ?? [],
          kindDay: sectionDayOf(current, card.sectionId, today()),
        })
        if (next === card) return card
        // «Kommt nicht mit (Frist …)» wie bei `editChange` nachführen.
        const task = next.previousDrafts.TASK
        if (next.draft.kind !== 'CHANGE' || task?.kind !== 'TASK') {
          return { ...next, lastError: null }
        }
        const draft = withLeftOut(next.draft, task, next.modelEntry, leftOutContext())
        return { ...next, draft: validateChangeDraft(draft, editContext()), lastError: null }
      },
      { reconcile: true },
    )
    // Wie `switchKind`: Die neue Art kann ein Duplikat sein.
    if (id === 'KIND') void recheck([entryId], false)
  }

  // ── Unteraufgaben ───────────────────────────────────────────────────────

  /**
   * «Als eigene Aufgaben»: falsch zusammengefasste Punkte werden eigene Karten;
   * der Hinweis bietet «Rückgängig» an, danach steht an der ersten der neuen
   * Karten «Wieder … zusammenfassen» (`rejoinSteps`).
   */
  function separateSteps(entryId: string): void {
    const current = visible()
    if (!current) return
    if (current.pendingCommit.includes(entryId)) {
      // Vielleicht schon angelegt (Antwort verloren): Getrenntes entstünde doppelt.
      showNotice('Erfassen', 'Vielleicht schon gespeichert. Bitte zuerst nochmals «Übernehmen».')
      return
    }
    const split = splitSteps(current, entryId, newUuid, editContext())
    if (!split) return
    commitError.value = null
    setRecord(reconciled(split.record))
    landingCardId.value = split.added[0] ?? null
    // Auch die Hauptkarte: Ohne Schritte passt zu ihr vielleicht eine Vorlage.
    void recheck([entryId, ...split.added], false)
    const count = split.added.length
    const notice = showNotice(
      'Erfassen',
      count === 1 ? 'Eine eigene Aufgabe' : `${count} eigene Aufgaben`,
      {
        label: 'Rückgängig',
        run: () => rejoin(split),
      },
    )
    splitNotices.set(notice, { original: split.original, added: split.added })
  }

  function rejoin(split: DictationStepSplit): void {
    const latest = visible()
    const joined = latest && !committing.value ? undoSplit(latest, split, editContext()) : null
    if (!latest || !joined) {
      showNotice('Erfassen', 'Schon übernommen oder geändert, nichts zurückzunehmen.')
      return
    }
    if (
      losesDetails(latest, split) &&
      !window.confirm(
        'Fristen, Orte und andere Angaben der einzelnen Aufgaben gehen verloren, nur ihre Titel bleiben.',
      )
    ) {
      return
    }
    commitError.value = null
    setRecord(reconciled(joined))
    landingCardId.value = split.original.entryId
    void recheck([split.original.entryId], false)
  }

  /** Titel der Karte, zu der sich diese getrennte Aufgabe wieder zusammenfassen lässt. */
  function rejoinOffer(entryId: string): string | null {
    const current = visible()
    const split = current && splitToUndo(current, entryId)
    return split ? split.original.draft.title || 'ohne Titel' : null
  }

  function rejoinSteps(entryId: string): void {
    const current = visible()
    const split = current && splitToUndo(current, entryId)
    if (split) rejoin(split)
  }

  /**
   * Eine Änderung ohne passende Aufgabe wird eine neue Aufgabe mit den
   * genannten Punkten, gleich angehakt.
   */
  function stepsAsNewTask(entryId: string): void {
    switchKind(entryId, 'TASK')
    updateCard(
      entryId,
      (card) =>
        card.draft.kind === 'TASK' && card.draft.duplicate === null
          ? { ...card, checked: true, lostCheck: false }
          : card,
      { reconcile: true },
    )
    landingCardId.value = entryId
  }

  /**
   * «Zu ‹…› hinzufügen»: Die Aufgabe gibt es schon; ihre Karte wird die
   * Änderung, die Unteraufgaben und Orte dort anhängt. Der heutige Stand der
   * Aufgabe kommt frisch vom Server.
   */
  async function addToExisting(entryId: string): Promise<void> {
    const find = () => visible()?.cards.find((card) => card.entryId === entryId)
    const refused = () => committing.value || visible()?.pendingCommit.includes(entryId) === true
    const card = find()
    const targetId = card && addableTarget(card)
    if (!card || !targetId || card.draft.kind !== 'TASK' || adding.value.has(entryId)) return
    if (refused()) {
      showNotice('Erfassen', 'Vielleicht schon gespeichert. Bitte zuerst nochmals «Übernehmen».')
      return
    }
    let result: DictationTargetsResponse['results'][number] | undefined
    adding.value = new Set([...adding.value, entryId])
    try {
      const title = Array.from(card.draft.title.trim()).slice(0, 200).join('')
      const response = await targetsMutation.mutateAsync({
        entries: [
          {
            entryId,
            op: 'UPDATE',
            targetKind: 'TASK',
            query: { title, day: null, dayFlexible: false, time: null, shop: null },
            targetId,
            ready: false,
          },
        ],
      })
      result = response.results[0]
    } catch (error) {
      showNotice('Erfassen', error instanceof ApiError ? error.message : NO_SIGNAL_REVIEW)
      return
    } finally {
      adding.value = new Set([...adding.value].filter((id) => id !== entryId))
    }
    // Inzwischen geändert, übernommen oder verworfen: nichts mehr umwandeln.
    const latest = find()
    if (!latest || refused() || addableTarget(latest) !== targetId) return
    const added = addToTask(latest, targetId, result?.candidates ?? [], editContext())
    if (result?.targetGone || !added) {
      showNotice('Erfassen', 'Diese Aufgabe ist nicht mehr offen.')
      void recheck([entryId], false)
      return
    }
    const refusal = addRefusal(added.draft)
    if (refusal) {
      showNotice('Erfassen', refusal)
      return
    }
    // Wer inzwischen anderswo tippt oder etwas geöffnet hat, behält den Fokus.
    const active = document.activeElement
    const elsewhere =
      active !== null &&
      active !== document.body &&
      !active.closest(`[id="dictation-card-${entryId}"]`)
    updateCard(entryId, () => added, { reconcile: true })
    if (!elsewhere) landingCardId.value = entryId
  }

  function changeShipmentType(entryId: string, type: DictationShipmentKind): void {
    updateCard(entryId, (card) => {
      if (card.draft.kind !== 'SHIPMENT' || card.draft.shipmentType === type) return card
      // Verschiebt das Datum, setzt `planTask` neu und nimmt die Marken der Sendungsart weg.
      return { ...card, draft: setShipmentType(card.draft, type), lastError: null }
    })
  }

  // ── Neuprüfung ──────────────────────────────────────────────────────────

  /**
   * Fragt `duplicates` für die genannten Karten (alle übernehmbaren, wenn
   * `null`) und arbeitet die Antwort samt Vergangenheit, Läden und Tags ein.
   * Mit `strict` bricht ein Fehler ab (vor dem Übernehmen); sonst gilt, was
   * ankam, und Karten ohne Antwort behalten ihre Marke.
   */
  async function recheck(
    entryIds: readonly string[] | null,
    strict: boolean,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    const ctx = await recheckContext(strict)
    if (!ctx) return { ok: false, message: NO_SIGNAL_REVIEW }
    const subject = (visible()?.cards ?? []).filter(
      (card) =>
        isCommittableKind(card.draft.kind) &&
        (entryIds === null || entryIds.includes(card.entryId)),
    )
    const results: DictationDuplicatesResponse['results'] = []
    const asked: DictationDuplicatesRequest['entries'] = []
    for (const batch of chunks(subject, DUPLICATES_BATCH)) {
      const request = duplicatesRequestOf(batch)
      if (!request) continue
      asked.push(...request.entries)
      try {
        const response = await duplicatesMutation.mutateAsync(request)
        results.push(...response.results)
      } catch (error) {
        if (strict) {
          return {
            ok: false,
            message: error instanceof ApiError ? error.message : NO_SIGNAL_REVIEW,
          }
        }
        break
      }
    }
    const latest = visible()
    if (latest) {
      const newMatchOn = !strict && !committing.value
      setRecord(applyDuplicatesResponse(latest, { results }, ctx, { newMatchOn, asked }))
    }
    return recheckTargets(entryIds, strict)
  }

  /**
   * Fragt `targets` für die Änderungskarten (alle, wenn `null`) und arbeitet
   * frische Kandidaten und «vorher» ein (`applyTargetsResponse`). Mit
   * `strict` bricht ein Fehler ab (vor dem Übernehmen).
   */
  async function recheckTargets(
    entryIds: readonly string[] | null,
    strict: boolean,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    const subject = (visible()?.cards ?? []).filter(
      (card) =>
        card.draft.kind === 'CHANGE' && (entryIds === null || entryIds.includes(card.entryId)),
    )
    if (subject.length === 0) return { ok: true }
    const results: DictationTargetsResponse['results'] = []
    for (const batch of chunks(subject, DICTATION_TARGETS_MAX_ENTRIES)) {
      const request = targetsRequestOf(batch)
      if (!request) continue
      try {
        const response = await targetsMutation.mutateAsync(request)
        results.push(...response.results)
      } catch (error) {
        if (strict) {
          return {
            ok: false,
            message: error instanceof ApiError ? error.message : NO_SIGNAL_REVIEW,
          }
        }
        break
      }
    }
    const latest = visible()
    if (latest) setRecord(applyTargetsResponse(latest, { results }, editContext()))
    return { ok: true }
  }

  /**
   * Beim Öffnen des Diktats in «Neu erfassen» (Fenster bzw. Seite
   * `/erfassen`): die Warteschlange anstossen
   * (wartende und verwaiste Texte holen ihr Ergebnis ab oder werden jetzt
   * aufgeteilt), dann die Prüfliste neu prüfen.
   */
  async function reopen(): Promise<void> {
    await loadFor(session.user?.workspaceId ?? null)
    const current = visible()
    if (!current) return
    queue?.kick('OPEN')
    if (current.cards.some((card) => isSendableKind(card.draft.kind))) {
      await recheck(null, false)
    }
  }

  // ── Übernehmen und Verwerfen ────────────────────────────────────────────

  /**
   * Karten in Paketen (100 Karten, rund 90 kB) an `commit`. Vor jedem Paket
   * gelten seine Karten als ungewiss (`pendingCommit`), bis die Antwort da
   * ist. `false` bei einem Fehler der Anfrage (dann steht `commitError`).
   */
  async function sendCommit(entryIds: readonly string[], tally: CommitTally): Promise<boolean> {
    const start = visible()
    if (!start) return false
    const wanted = new Set(entryIds)
    const cards = start.cards.filter((card) => wanted.has(card.entryId))
    for (const batch of commitBatches(start, cards, COMMIT_BATCH)) {
      const latest = visible()
      if (!latest) return false
      const ids = new Set(batch.map((card) => card.entryId))
      const fresh = latest.cards.filter((card) => ids.has(card.entryId))
      if (fresh.length === 0) continue
      const marked = markPendingCommit(latest, [...ids])
      setRecord(marked)
      try {
        const response = await commitMutation.mutateAsync(
          commitRequestOf(marked, fresh, shopList()),
        )
        // Inzwischen verworfen: nichts wiederherstellen. Ein «Rückgängig»
        // bringt die Karten samt `pendingCommit` zurück.
        const now = visible()
        if (!now) return false
        const { record: next, ...more } = applyCommitResults(now, response.results, shopList())
        setRecord(next)
        addTally(tally, more)
      } catch (error) {
        const now = visible()
        if (now && commitSurelyRejected(error)) setRecord(clearPendingCommit(now, [...ids]))
        commitError.value = error instanceof ApiError ? error.message : NO_SIGNAL_REVIEW
        return false
      }
    }
    return true
  }

  /**
   * «Übernehmen»: zuerst Karten nochmals senden, deren Antwort beim letzten
   * Mal verloren ging (sonst hielte die Neuprüfung sie für Duplikate ihrer
   * selbst), dann neu prüfen und die angehakten, nicht roten Karten senden.
   * `CLOSED`, wenn die Prüfliste fertig ist.
   */
  async function commit(): Promise<'CLOSED' | 'OPEN'> {
    if (committing.value) return 'OPEN'
    committing.value = true
    commitError.value = null
    focusCardId.value = null
    try {
      const start = visible()
      if (!start) return 'CLOSED'
      const tally: CommitTally = emptyTally()

      // 1. Ungewisse Karten aus einem früheren Versuch; abgehakte entscheidet die Person.
      const pending = pendingCommitCards(start).map((card) => card.entryId)
      if (pending.length !== start.pendingCommit.length) {
        setRecord({ ...start, pendingCommit: pending })
      }
      // Ohne geladene Orte ginge ein Einkaufsgang verloren.
      if (pending.length > 0) await recheckContext(false)
      let ok = pending.length === 0 || (await sendCommit(pending, tally))

      // 2. Neu prüfen, 3. senden.
      if (ok) {
        const before = visible()
        if (!before) return 'CLOSED'
        setRecord({
          ...before,
          cards: before.cards.map((card) =>
            card.lostCheck ? { ...card, lostCheck: false } : card,
          ),
        })
        const checked = await recheck(null, true)
        if (!checked.ok) {
          commitError.value = checked.message
          ok = false
        } else {
          const sendable = sendableCards(visible()?.cards ?? []).map((card) => card.entryId)
          ok = await sendCommit(sendable, tally)
        }
      }

      const after = visible()
      if (!after) return 'CLOSED'
      const pruned = pruneSections(after)
      keepSamples(after, pruned)
      setRecord(pruned)
      const notice = commitNotice(tally)
      if (notice) {
        const undoIds = [...tally.undoEntryIds]
        showNotice(
          'Übernommen',
          notice.text,
          notice.undo
            ? {
                label: 'Rückgängig',
                run: async () => {
                  // Fehler (kein Netz) meldet `runNoticeAction` selbst.
                  const response = await undoMutation.mutateAsync({ entryIds: undoIds })
                  const message = undoNotice(response.results)
                  showNotice(message.title, message.text)
                },
              }
            : undefined,
        )
      }
      const final = visible()!
      if (ok && !commitError.value && shouldCloseRecord(final)) {
        keepSamples(final, null)
        await removeRecord()
        return 'CLOSED'
      }
      focusCardId.value = firstAttentionCard(final.cards)
      return 'OPEN'
    } finally {
      committing.value = false
    }
  }

  /** «Verwerfen»: 10 s lang rückgängig zu machen, auch über ein Neuladen hinweg. */
  function discard(): void {
    const current = visible()
    if (!current) return
    voice.cancel()
    const discardedAt = new Date().toISOString()
    commitError.value = null
    record.value = { ...current, discardedAt }
    void persistNow()
    scheduleDiscard(discardedAt)
    // Erst senden, wenn «Rückgängig» vorbei ist.
    const kept = keepSamples(current, null, { delayMs: DISCARD_UNDO_MS + 1000 })
    const what =
      kept.length > 0
        ? 'Das Diktat bleibt zum Verbessern aufbewahrt (Einstellungen, Erfassen).'
        : 'Text und Karten werden gelöscht.'
    showNotice('Prüfliste verworfen', what, {
      label: 'Rückgängig',
      run: () => {
        const latest = record.value
        if (!latest || latest.discardedAt !== discardedAt) return
        if (discardTimer) clearTimeout(discardTimer)
        discardTimer = null
        samples.drop(kept)
        record.value = { ...latest, discardedAt: null }
        void persistNow()
        // Wartende Texte kommen mit zurück und gehen jetzt weiter.
        queue?.kick('OPEN')
      },
    })
  }

  return {
    status,
    shops,
    tags,
    record: current,
    cards,
    errands,
    hasCards,
    hasText,
    draftSection,
    pendingSections,
    listedSections,
    resplitBlocked,
    dailyLimit,
    awaiting: computed(() => awaiting.value),
    inflight: computed(() => inflight.value),
    online: computed(() => online.value),
    committing: computed(() => committing.value),
    commitError: computed(() => commitError.value),
    focusCardId,
    landingCardId,
    setText,
    split,
    tryNow,
    editQueued,
    stopWaiting,
    removeSection,
    resplit,
    flagSection,
    toggle,
    hide,
    edit,
    useTemplate,
    editUntypedTitle,
    adopt,
    switchKind,
    answer,
    chooseTarget,
    editChange,
    setChangeOp,
    restoreChange,
    changeShipmentType,
    separateSteps,
    rejoinOffer,
    rejoinSteps,
    stepsAsNewTask,
    addToExisting,
    adding: computed(() => adding.value),
    reopen,
    commit,
    discard,
    flush: persistNow,
    voice,
  }
}

/**
 * Das Mikrofon des Diktats (`docs/spec-diktat-stimme.md`, 6.2): die Aufnahme
 * (`useDictationVoice`) samt Ziel im Datensatz. Jedes endgültige Stück geht
 * sofort per `setText` in den Abschnitt (gesichert wie getippter Text); der
 * Zwischentext ist nur Anzeige.
 */
function createVoice(runner: boolean, setText: (sectionId: string | null, text: string) => void) {
  const queryClient = useQueryClient()
  const status = useDictationVoiceStatus()
  const invalidate = () =>
    void queryClient.invalidateQueries({ queryKey: qk.dictation.voiceStatus() })

  const engine =
    runner || !voiceEngine
      ? useDictationVoice({
          fetchToken: async () => {
            try {
              return await fetchDictationVoiceToken()
            } catch (error) {
              if (error instanceof ApiError && error.status === 429) invalidate()
              throw error
            }
          },
          // Erst nach der Meldung den Status neu laden: sonst liest er
          // womöglich noch die volle Reservierung und sperrt den Knopf.
          // Ohne Meldung (kein Token) hat sich auf dem Server nichts geändert.
          reportUsage: (sessionId, seconds, init) =>
            reportDictationVoiceUsage({ sessionId, seconds }, init).finally(invalidate),
          onFinal: (piece) => {
            const target = voiceTarget.value
            if (!target) return
            const next = appendVoiceFinal(target, piece)
            voiceTarget.value = next.target
            const notice = voiceNoticeFor.value
            if (notice?.sectionId === target.sectionId && !notice.created) {
              voiceNoticeFor.value = { sectionId: target.sectionId, created: true }
            }
            setText(target.sectionId, next.text)
            // Nach einem Unterbruch kann die Seite gleich eingefroren oder
            // beendet werden: was jetzt noch kommt, sofort sichern.
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
              void persistNow()
            }
          },
          onFinished: ({ reason }) => {
            const target = voiceTarget.value
            voiceLastCaret.value =
              target && target.finals && reason !== 'CANCELLED'
                ? {
                    sectionId: target.sectionId,
                    caret: insertTranscript(target.before, target.finals, target.after).caret,
                  }
                : null
            voiceTarget.value = null
          },
        })
      : voiceEngine
  if (runner) voiceEngine = engine

  const recording = computed(() => engine.phase.value !== 'idle' && voiceTarget.value !== null)

  /**
   * Ist das Mikrofon eingerichtet? Laut Status; fehlt der (App ohne Empfang
   * geöffnet), gilt ohne Empfang der zuletzt bekannte Wert. So steht der Knopf
   * dann gesperrt mit Hinweis da, statt zu fehlen.
   */
  const lastKnownEnabled = shallowRef(readVoiceEnabled())
  watch(
    () => status.data.value?.enabled,
    (enabled) => {
      if (enabled === undefined) return
      lastKnownEnabled.value = enabled
      writeVoiceEnabled(enabled)
    },
    { immediate: true },
  )
  const enabled = computed<boolean | undefined>(() => {
    const known = status.data.value?.enabled
    if (known !== undefined) return known
    return !online.value && lastKnownEnabled.value ? true : undefined
  })

  /**
   * Gehört die laufende Aufnahme zu diesem Feld? Ein Feld ohne Abschnitt
   * gibt es nur, solange kein Text im Feld steht; dann schreibt jede Aufnahme
   * dorthin. Auch im kurzen Moment, in dem ihr erstes Stück den Abschnitt
   * angelegt hat, das Feld ihn aber noch nicht bekommen hat (sonst flackerte
   * die Live-Anzeige).
   */
  function isRecordingFor(section: DictationSection | null): boolean {
    const target = voiceTarget.value
    if (!recording.value || !target) return false
    return section ? section.sectionId === target.sectionId : true
  }

  /**
   * Steht der Hinweis der letzten Aufnahme unter diesem Feld? Unter einem
   * Abschnitt nur, solange er bearbeitbar ist; unter einem Feld ohne
   * Abschnitt nur, wenn die Aufnahme nie einen Abschnitt hatte (etwa
   * Mikrofon verweigert bei leerem Feld). Ein aufgeteilter oder verworfener
   * Abschnitt nimmt seinen Hinweis also mit.
   */
  function hasNoticeFor(section: DictationSection | null): boolean {
    const notice = voiceNoticeFor.value
    if (!engine.notice.value || !notice) return false
    if (section) return section.sectionId === notice.sectionId && section.state === 'DRAFT'
    return !notice.created
  }

  /**
   * Eine Aufnahme in diesen Abschnitt (oder ein leeres Feld) starten.
   * Synchron im Tipp aufrufen (iOS). `at`: Cursor bzw. Markierung, wenn das
   * Feld beim Tipp den Fokus hatte, sonst `null` (ans Ende). `fieldText`:
   * was gerade im Feld steht (Grundlage für `at`; siehe `voiceTargetFor`).
   */
  function start(
    section: DictationSection | null,
    at: InsertPoint | null,
    fieldText?: string,
  ): void {
    const current = status.data.value
    if (!current?.enabled || recording.value) return
    const { target, seed } = voiceTargetFor({ section, fieldText, at, newSectionId: newUuid() })
    if (seed !== null) setText(target.sectionId, seed)
    voiceTarget.value = target
    voiceNoticeFor.value = { sectionId: target.sectionId, created: target.created }
    voiceLastCaret.value = null
    const started = engine.start({
      maxSeconds: voiceMaxSecondsOf(current),
      configMaxSeconds: current.maxSeconds,
    })
    if (!started) voiceTarget.value = null
  }

  return {
    status,
    enabled,
    phase: engine.phase,
    interim: engine.interim,
    capturedSeconds: engine.capturedSeconds,
    maxSeconds: engine.maxSeconds,
    notice: engine.notice,
    recording,
    /** Text der laufenden Aufnahme samt Stelle des Zwischentexts. */
    live: computed(() => {
      const target = voiceTarget.value
      return target ? insertTranscript(target.before, target.finals, target.after) : null
    }),
    lastCaret: computed(() => voiceLastCaret.value),
    isRecordingFor,
    hasNoticeFor,
    start,
    stop: () => engine.stop(),
    cancel: () => engine.cancel(),
    clearNotice: () => engine.clearNotice(),
  }
}

export type DictationApi = ReturnType<typeof useDictation>

const DICTATION_KEY: InjectionKey<DictationApi> = Symbol('dictation')

/**
 * Die `AppShell` baut den Baustein einmal, samt Läufer der Warteschlange, und
 * reicht ihn an «Neu erfassen», Textfeld, Prüfliste und Karten weiter. So
 * hängen nicht an jeder Karte eigene Abfragen und Mutationen, und wartende
 * Texte gehen hinaus, auch wenn keine Oberfläche des Diktats offen ist.
 */
export function provideDictation(): DictationApi {
  const api = useDictation({ runner: true })
  provide(DICTATION_KEY, api)
  return api
}

/** Der weitergereichte Baustein, sonst ein eigener (ohne Läufer). */
export function injectDictation(): DictationApi {
  return inject(DICTATION_KEY, null) ?? useDictation()
}
