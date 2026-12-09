<script setup lang="ts">
import {
  localDateOf,
  matchShop,
  parseItemShorthand,
  parseShipmentShorthand,
  resolveShopQuery,
  shopNameFromQuery,
  type CreateProcurementItemRequest,
  type ParsedShipmentShorthand,
  type TaskDto,
} from '@planner/shared'
import { Plus } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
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
import DictationPanel from '@/components/dictation/DictationPanel.vue'
import ShorthandPreview from '@/components/procurement/ShorthandPreview.vue'
import TaskDialog from '@/components/task/TaskDialog.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { injectDictation } from '@/composables/useDictation'
import { registerDictationSurface } from '@/composables/useDictationSurface'
import { useKeyboardInset } from '@/composables/useKeyboardInset'
import { useMediaQuery, WIDE_QUERY } from '@/composables/useMediaQuery'
import { useModalFocus } from '@/composables/useModalFocus'
import { showNotice } from '@/composables/useNotices'
import { newItem, newShipment, type ShipmentDraft } from '@/composables/useProcurementDialogs'
import { dictationTabVisible, focusTarget } from '@/lib/quick-capture'

/**
 * Schnellerfassung auf dem Telefon: eine Zeile, und es steht.
 *
 * Ein Blatt von unten statt des vollen Dialogs — unterwegs will man etwas
 * festhalten, nicht Randbedingungen ausfüllen. Vier Arten, umschaltbar:
 *
 * - **Aufgabe:** der Titel genügt. „Details" öffnet den gewohnten Dialog im
 *   Anlegemodus mit dem Titel; angelegt wird erst dort beim Speichern
 *   (Entscheid 03.12.2026), «Abbrechen» gibt den Titel ans Blatt zurück. Ist gerade nach einem Tag
 *   gefiltert, bekommt sie diesen Tag — sonst verschwände sie nach dem
 *   Anlegen sofort aus der Liste, in der man steht.
 * - **Besorgen:** Kurzschrift «Milch 2l @coop bis fr» → ein Artikel.
 * - **Sendung:** Kurzschrift «abholen @post bis 12.12.» → eine Sendung.
 * - **Diktat:** alles in einem Zug sprechen; Claude teilt auf, die
 *   Prüfliste zeigt die Vorschläge, «Übernehmen» legt an
 *   (`docs/spec-diktat.md`, 5.4). Der Reiter ist sichtbar, wenn das Diktat
 *   eingerichtet ist, eine offene Prüfliste Karten hat (die lässt sich auch
 *   ohne Schlüssel noch übernehmen) oder ein gespeicherter Text wartet.
 *   Den Baustein samt Warteschlange (Stufe 2) baut die `AppShell`; hier
 *   zeigt `DictationPanel` Prüfliste, wartende Texte und Feld
 *   (`docs/spec-diktat-geraete-stufe2.md`, B.8 und B.9). Das Blatt meldet
 *   sich als Oberfläche des Diktats an (`useDictationSurface`).
 *
 * Ab `md` (Tablet, Computer) ist das Blatt verborgen; das Diktat öffnet dort
 * der Eintrag «Diktat» in der Seitenleiste als Dialog (`DictationDialog`,
 * A.1). Wechselt das Layout ins breite, schliesst das Blatt; eine Prüfliste
 * bleibt im Datensatz.
 *
 * Bei beiden Kurzschriften zeigt `ShorthandPreview`, was erkannt wurde. Ein
 * unbekannter Laden wird beim Absenden angelegt, ein mehrdeutiger fällt weg
 * (Entscheid in der Spezifikation, 2.5). „Details" öffnet dort den
 * Anlegemodus mit dem Erkannten, statt sofort anzulegen.
 *
 * **Tastatur sofort:** Das Blatt bleibt gerendert und liegt geschlossen
 * ausserhalb des Bildschirms (`inert`). Der Tipp auf den runden Knopf setzt
 * den Fokus im Klick-Ereignis selbst und synchron; nur so öffnet iOS die
 * Tastatur.
 */
type Mode = 'task' | 'item' | 'shipment' | 'dictation'
type ShorthandMode = Exclude<Mode, 'dictation'>
const MODES: Array<{ value: Mode; label: string }> = [
  { value: 'task', label: 'Aufgabe' },
  { value: 'item', label: 'Besorgen' },
  { value: 'shipment', label: 'Sendung' },
  { value: 'dictation', label: 'Diktat' },
]
const PLACEHOLDERS: Record<ShorthandMode, string> = {
  task: 'Neue Aufgabe …',
  item: 'Milch 2l @coop bis fr',
  shipment: 'abholen @post bis 12.12.',
}
const FIELD_LABELS: Record<ShorthandMode, string> = {
  task: 'Titel der Aufgabe',
  item: 'Artikel in Kurzschrift',
  shipment: 'Sendung in Kurzschrift',
}

/** Ein Wisch nach unten um so viele Pixel schliesst das Blatt. */
const SWIPE_CLOSE_PX = 60

/**
 * Der letzte Modus bleibt stehen: wer im Laden steht, erfasst mehrere
 * Artikel nacheinander. `localStorage` kann fehlen oder werfen (privates
 * Fenster) — dann gilt einfach „Aufgabe".
 */
const MODE_KEY = 'planner.quickCapture.mode'
function readMode(): Mode {
  try {
    const stored = window.localStorage.getItem(MODE_KEY)
    if (stored === 'task' || stored === 'item' || stored === 'shipment' || stored === 'dictation') {
      return stored
    }
  } catch {
    // kein Speicher — Vorgabe
  }
  return 'task'
}
function writeMode(next: Mode): void {
  try {
    window.localStorage.setItem(MODE_KEY, next)
  } catch {
    // kein Speicher — der Modus gilt nur bis zum Neuladen
  }
}

const route = useRoute()
const createTask = useCreateTask()
const createItem = useCreateProcurementItem()
const createShipment = useCreateShipment()
const createShop = useCreateShop()
const deleteItem = useDeleteProcurementItem()
const deleteShipment = useDeleteShipment()
const shops = useShops()
const shopList = computed(() => shops.data.value ?? [])

const open = ref(false)
const mode = ref<Mode>(readMode())
const title = ref('')
const error = ref('')
const busy = ref(false)
/** «Details …» bei Aufgabe: der Titel für den Anlegemodus (angelegt wird erst beim Speichern). */
const detailTitle = ref<string | null>(null)
/** Ob der Anlegedialog angelegt hat (`saved` kommt vor `close`). */
const detailSaved = ref(false)
const sheet = ref<HTMLElement | null>(null)
/** Der runde Knopf: Dorthin geht der Fokus beim Schliessen (iOS fokussiert ihn beim Tippen nicht). */
const fab = ref<HTMLElement | null>(null)

/*
 * Tab im Kreis, solange das Blatt offen ist; beim Schliessen zurück zum
 * Knopf. Den Fokus beim Öffnen setzt das Blatt selbst und synchron (iOS);
 * steht er danach nicht im Blatt (Prüfliste, keine Tastatur), geht er auf
 * das Blatt selbst.
 */
const modalFocus = useModalFocus(sheet, {
  open: () => open.value,
  returnFallback: () => fab.value,
})

const tagId = computed(() => (typeof route.query.tag === 'string' ? route.query.tag : null))

// ── Diktat ──────────────────────────────────────────────────────────────────

// Der Baustein kommt aus der `AppShell` (dort lebt auch die Warteschlange).
const dictation = injectDictation()
const { inset, viewportHeight } = useKeyboardInset()

/**
 * Der Reiter «Diktat»: eingerichtet, offene Prüfliste oder gespeicherter
 * Text. Lädt der Stand noch oder scheiterte er ohne Empfang, bleibt ein
 * zuletzt gewählter Diktat-Reiter stehen, statt auf «Aufgabe» zu springen.
 */
const dictationVisible = computed(() =>
  dictationTabVisible({
    enabled: dictation.status.data.value?.enabled,
    hasCards: dictation.hasCards.value,
    hasText: dictation.hasText.value,
    statusPending: dictation.status.isPending.value,
    statusFailed: dictation.status.isError.value,
    lastMode: mode.value,
  }),
)
const modes = computed(() =>
  MODES.filter((option) => option.value !== 'dictation' || dictationVisible.value),
)
const activeMode = computed<Mode>(() =>
  mode.value === 'dictation' && !dictationVisible.value ? 'task' : mode.value,
)
const shorthandMode = computed<ShorthandMode>(() =>
  activeMode.value === 'dictation' ? 'task' : activeMode.value,
)
/** Mit Karten die Prüfliste, sonst das Textfeld. */
const showReview = computed(() => activeMode.value === 'dictation' && dictation.hasCards.value)

/**
 * Unten Platz für den Home-Balken, aber nur ohne Tastatur: Mit offener
 * Tastatur liegt das Blatt auf ihr, der Abstand wäre verschenkt.
 */
const bottomPadding = computed(() =>
  inset.value > 0 ? 'pb-4' : 'pb-[calc(1rem+env(safe-area-inset-bottom))]',
)

const sheetStyle = computed(() => ({
  bottom: open.value ? `${inset.value}px` : '0px',
  maxHeight: viewportHeight.value ? `${viewportHeight.value - 16}px` : '90dvh',
}))

/** Fokus ins Feld, ausser in der Prüfliste (dort soll keine Tastatur aufgehen). */
function focusNow(): void {
  if (!sheet.value || showReview.value) return
  // Ohne sichtbares Feld (Aufnahme schliesst noch ab) das Blatt selbst.
  ;(focusTarget(sheet.value) ?? sheet.value).focus()
}

async function focusField(): Promise<void> {
  await nextTick()
  focusNow()
}

/**
 * Öffnen: erst `inert` weg und der Fokus ins Feld, synchron im
 * Klick-Ereignis, danach `open`. Sonst öffnet iOS die Tastatur nicht.
 */
function openSheet(): void {
  if (!open.value) modalFocus.rememberFocus()
  if (sheet.value) sheet.value.inert = false
  focusNow()
  open.value = true
}

function close(): void {
  open.value = false
  // Eine laufende Aufnahme sauber beenden; ihr Text landet trotzdem im Abschnitt.
  dictation.voice.stop()
  void dictation.flush()
}

/** Escape schliesst, aber nie während einer Komposition (die bricht Escape ab). */
function onEscape(event: KeyboardEvent): void {
  if (!event.isComposing) close()
}

// Ab `md` übernimmt der Dialog; ein offenes Blatt schliesst.
const wide = useMediaQuery(WIDE_QUERY)
watch(wide, (isWide) => {
  if (isWide && open.value) close()
})

watch(open, (isOpen) => {
  if (!isOpen) {
    const active = document.activeElement
    if (active instanceof HTMLElement && sheet.value?.contains(active)) active.blur()
    return
  }
  error.value = ''
  if (activeMode.value === 'dictation') void dictation.reopen()
})

let touchStartY: number | null = null
function onTouchStart(event: TouchEvent): void {
  touchStartY = event.touches[0]?.clientY ?? null
}
function onTouchEnd(event: TouchEvent): void {
  const endY = event.changedTouches[0]?.clientY
  if (touchStartY !== null && endY !== undefined && endY - touchStartY > SWIPE_CLOSE_PX) close()
  touchStartY = null
}

function setMode(next: Mode): void {
  // Ein anderer Reiter blendet das Feld aus: eine laufende Aufnahme beenden.
  if (next !== 'dictation') dictation.voice.stop()
  mode.value = next
  error.value = ''
  writeMode(next)
  if (next === 'dictation' && open.value) void dictation.reopen()
  void focusField()
}

/**
 * Das Diktat im Blatt öffnen (Aktion «Prüfen» bzw. «Ansehen» einer Meldung
 * der Warteschlange). Steht schon der Reiter «Diktat», wie beim runden Knopf
 * mit synchronem Fokus; sonst zuerst den Reiter wechseln, dann fokussieren.
 */
function openDictationSheet(): void {
  if (activeMode.value === 'dictation') {
    openSheet()
    return
  }
  if (!open.value) modalFocus.rememberFocus()
  if (sheet.value) sheet.value.inert = false
  // Bei offenem Blatt prüft `setMode` neu, sonst der Watcher auf `open`.
  setMode('dictation')
  open.value = true
}

// Die Warteschlange meldet ihr Ergebnis nur, wenn das Diktat nicht offen ist.
const unregisterSurface = registerDictationSurface('sheet', {
  open: openDictationSheet,
  isOpen: () => open.value && activeMode.value === 'dictation',
})
onBeforeUnmount(unregisterSurface)

const pending = computed(
  () =>
    busy.value ||
    createTask.isPending.value ||
    createItem.isPending.value ||
    createShipment.isPending.value,
)

// ── Läden aus der Kurzschrift ────────────────────────────────────────────────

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

// ── Besorgen ────────────────────────────────────────────────────────────────

/**
 * Der Artikel aus der Kurzschrift — oder die Fehlermeldung. Mit `lenient`
 * («Details …») genügt auch eine Zeile ohne Namen: der Dialog fragt ihn ab.
 */
async function itemRequest(
  text: string,
  lenient: boolean,
): Promise<CreateProcurementItemRequest | string> {
  const parsed = parseItemShorthand(text, localDateOf(new Date()))
  if (parsed.errors.length && !lenient) return parsed.errors.join(' ')
  const shopIds = await resolveShops(parsed.shopQueries)
  return {
    name: parsed.name,
    ...(parsed.quantity ? { quantity: parsed.quantity } : {}),
    ...(parsed.neededBy ? { neededBy: parsed.neededBy } : {}),
    // Ohne `@`-Wort weglassen, nicht `[]`: kommt ein besorgter Artikel
    // gleichen Namens zurück auf die Liste, behält er so seine Läden samt
    // Preis und Gangreihenfolge.
    ...(shopIds.length ? { shops: shopIds.map((shopId) => ({ shopId })) } : {}),
  }
}

async function captureItem(text: string, withDetails: boolean): Promise<void> {
  const request = await itemRequest(text, withDetails)
  if (typeof request === 'string') {
    error.value = request
    return
  }
  if (withDetails) {
    finish()
    newItem(request)
    return
  }
  const result = await createItem.mutateAsync(request)
  finish()
  if (result.relisted) {
    showNotice('Wieder auf die Liste gesetzt', result.item.name)
    return
  }
  showNotice('Auf die Einkaufsliste gesetzt', result.item.name, {
    label: 'Rückgängig',
    run: async () => {
      await deleteItem.mutateAsync(result.item.id)
    },
  })
}

// ── Sendungen ───────────────────────────────────────────────────────────────

/**
 * Baut die Sendung aus der Kurzschrift.
 *
 * «Liegt bereit» und Rücksendungen/Verschicken mit Ort planen das Abholen
 * bzw. Abgeben gleich ein (`planTask`) — wer «abholen @post» tippt, will
 * daran erinnert werden. Ohne Titel wählt der Server einen
 * («Rücksendung Zalando», «Paket von Digitec»).
 */
async function shipmentDraft(parsed: ParsedShipmentShorthand): Promise<ShipmentDraft> {
  const shopId = parsed.merchantQuery ? await resolveShop(parsed.merchantQuery) : null
  const placeId = parsed.placeQuery ? await resolveShop(parsed.placeQuery) : null
  const draft: ShipmentDraft = {
    kind: parsed.kind,
    direction: parsed.direction,
    ...(parsed.title ? { title: parsed.title } : {}),
    ...(shopId ? { shopId } : {}),
    ...(parsed.tracking ? { tracking: parsed.tracking } : {}),
  }
  switch (parsed.kind) {
    case 'EXPECTED':
      if (parsed.date) draft.expectedOn = parsed.date
      break
    case 'READY':
      draft.readyAt = new Date().toISOString()
      if (placeId) draft.pickupShopId = placeId
      if (parsed.date) draft.pickupUntil = parsed.date
      draft.planTask = true
      break
    case 'RETURN':
    case 'SEND':
      draft.outKind = parsed.outKind ?? parsed.kind
      if (placeId) draft.pickupShopId = placeId
      if (parsed.date) draft.sendBy = parsed.date
      if (parsed.kind === 'RETURN' && parsed.replaceNeeded) draft.replaceNeeded = true
      if (placeId) draft.planTask = true
      break
  }
  return draft
}

async function captureShipment(text: string, withDetails: boolean): Promise<void> {
  const parsed = parseShipmentShorthand(text, localDateOf(new Date()))
  const draft = await shipmentDraft(parsed)
  if (withDetails) {
    finish()
    newShipment(draft)
    return
  }
  const { kind: _kind, ...request } = draft
  const result = await createShipment.mutateAsync({ ...request, direction: parsed.direction })
  finish()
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
}

// ── Aufgabe ─────────────────────────────────────────────────────────────────

async function captureTask(text: string, withDetails: boolean): Promise<void> {
  if (withDetails) {
    // Nichts anlegen: der Dialog öffnet im Anlegemodus mit dem Titel; erst
    // «Anlegen» dort legt die Aufgabe an.
    finish()
    detailTitle.value = text
    return
  }
  await createTask.mutateAsync({
    title: text,
    ...(tagId.value ? { tagIds: [tagId.value] } : {}),
  })
  finish()
  showNotice('Aufgabe angelegt', text)
}

/**
 * Der Anlegedialog schliesst. Ohne Anlegen kommt der Titel zurück ins Blatt,
 * damit «Abbrechen» nichts Getipptes verliert.
 */
function closeTaskDetails(saved: boolean): void {
  const text = detailTitle.value
  detailTitle.value = null
  detailSaved.value = false
  if (!saved && text && !title.value.trim()) title.value = text
}

function detailCreated(task: TaskDto): void {
  detailSaved.value = true
  showNotice('Aufgabe angelegt', task.title)
}

function finish(): void {
  title.value = ''
  open.value = false
}

async function capture(withDetails: boolean): Promise<void> {
  const text = title.value.trim()
  if (!text || pending.value || activeMode.value === 'dictation') return
  error.value = ''
  busy.value = true
  try {
    if (activeMode.value === 'item') await captureItem(text, withDetails)
    else if (activeMode.value === 'shipment') await captureShipment(text, withDetails)
    else await captureTask(text, withDetails)
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <!--
    Nicht im Ladenmodus: dort liegt unten die feste Leiste mit «Einkauf
    abschliessen» und der Rückfrage «Ja/Nein» — der Knopf läge genau darüber
    und finge den Daumen ab.
  -->
  <button
    v-if="route.name !== 'besorgen-laden'"
    ref="fab"
    type="button"
    class="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-4 z-30 flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg md:hidden"
    :aria-label="
      dictation.hasCards.value ? 'Schnell erfassen, Diktat bereit zur Prüfung' : 'Schnell erfassen'
    "
    @click="openSheet"
  >
    <Plus class="size-6" aria-hidden="true" />
    <!-- Eine offene Prüfliste wartet. -->
    <span
      v-if="dictation.hasCards.value"
      class="absolute right-1 top-1 size-3.5 rounded-full bg-destructive ring-2 ring-background"
      aria-hidden="true"
    />
  </button>

  <!-- Ein Tipp daneben schliesst nur das Blatt; eine Prüfliste bleibt. -->
  <div
    class="fixed inset-0 z-50 bg-black/40 transition-opacity md:hidden"
    :class="open ? 'opacity-100' : 'pointer-events-none opacity-0'"
    aria-hidden="true"
    @click="close"
  />

  <!--
    Das Blatt bleibt gerendert und liegt geschlossen unterhalb des
    Bildschirms (`inert`, `aria-hidden`): Nur so lässt sich der Fokus im Tipp
    auf den runden Knopf synchron setzen.
  -->
  <div
    ref="sheet"
    class="fixed inset-x-0 z-50 flex flex-col rounded-t-xl border-t bg-card shadow-lg transition-transform focus:outline-none md:hidden"
    :class="open ? 'translate-y-0' : 'translate-y-full'"
    :style="sheetStyle"
    role="dialog"
    :aria-modal="open"
    :aria-hidden="!open"
    :inert="!open"
    aria-label="Schnellerfassung"
    tabindex="-1"
    @keydown.esc="onEscape"
  >
    <!-- Griff und Reiter: ein Wisch nach unten schliesst. -->
    <div
      class="shrink-0 space-y-3 px-4 pt-2"
      @touchstart.passive="onTouchStart"
      @touchend="onTouchEnd"
    >
      <div class="mx-auto h-1.5 w-10 rounded-full bg-muted" aria-hidden="true" />
      <!-- Was erfasst wird; der letzte Modus bleibt stehen. -->
      <div class="flex rounded-md border p-0.5 text-sm" role="group" aria-label="Art">
        <button
          v-for="option in modes"
          :key="option.value"
          type="button"
          class="relative min-h-10 flex-1 rounded px-2"
          :class="activeMode === option.value ? 'bg-accent font-medium' : 'text-muted-foreground'"
          :aria-pressed="activeMode === option.value"
          @click="setMode(option.value)"
        >
          {{ option.label }}
        </button>
      </div>
    </div>

    <!--
      Ab `md` zeigt der Dialog das Diktat; hier dann nichts davon rendern,
      sonst stünden die Karten doppelt (gleiche `id`) im DOM.
    -->
    <div
      v-if="activeMode === 'dictation' && !wide"
      class="flex min-h-0 flex-1 flex-col p-4"
      :class="bottomPadding"
    >
      <DictationPanel @close="close" />
    </div>

    <form v-else class="space-y-3 p-4" :class="bottomPadding" @submit.prevent="capture(false)">
      <Input
        v-model="title"
        :placeholder="PLACEHOLDERS[shorthandMode]"
        :aria-label="FIELD_LABELS[shorthandMode]"
      />
      <ShorthandPreview
        v-if="shorthandMode !== 'task'"
        :kind="shorthandMode === 'item' ? 'item' : 'shipment'"
        :text="title"
        :shops="shopList"
      />
      <p v-if="error" class="text-sm text-destructive">{{ error }}</p>
      <div class="flex gap-2">
        <Button
          type="button"
          variant="outline"
          class="flex-1"
          :disabled="!title.trim() || pending"
          @click="capture(true)"
        >
          Details …
        </Button>
        <Button type="submit" class="flex-1" :disabled="!title.trim()" :loading="pending">
          Anlegen
        </Button>
      </div>
    </form>
  </div>

  <TaskDialog
    :open="detailTitle !== null"
    :task="null"
    :default-title="detailTitle"
    :default-tag-id="tagId"
    @saved="detailCreated"
    @close="closeTaskDetails(detailSaved)"
  />
</template>
