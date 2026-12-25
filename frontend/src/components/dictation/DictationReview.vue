<script setup lang="ts">
import {
  localDateOf,
  type DictationCommittableDraft,
  type DictationDraft,
  type DictationExistingDuplicate,
} from '@planner/shared'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import EventDialog from '@/components/event/EventDialog.vue'
import ItemDialog from '@/components/procurement/ItemDialog.vue'
import ShipmentDialog from '@/components/procurement/ShipmentDialog.vue'
import TaskDialog from '@/components/task/TaskDialog.vue'
import Button from '@/components/ui/Button.vue'
import { OPEN_ASK_SELECTOR } from '@/composables/useCardAsks'
import { injectDictation } from '@/composables/useDictation'
import { keyboardLikelyUp, useKeyboardInset } from '@/composables/useKeyboardInset'
import { finePointer } from '@/composables/useModalFocus'
import { useNow } from '@/composables/useNow'
import {
  asksOf,
  checkedCount,
  commitCount,
  hasOpenQuestion,
  openNote,
  openNoteText,
  sectionHeading,
} from '@/lib/dictation-review'
import { FOCUSABLE_SELECTOR, topOpenDialog } from '@/lib/focus-trap'
import DictationCapture from './DictationCapture.vue'
import DictationDraftCard from './DictationDraftCard.vue'
import DictationDuplicatePreview from './DictationDuplicatePreview.vue'
import DictationFlagButton from './DictationFlagButton.vue'

/**
 * Die Prüfliste: eine Karte pro erkanntem Eintrag, nach Diktat gruppiert.
 *
 * Nichts wird angelegt, bevor «Übernehmen» gedrückt ist. Davor prüft die
 * App nochmals auf gleiche Einträge; ein neues mögliches Duplikat nimmt den
 * Haken wieder weg. Gespeicherte Karten verschwinden, gescheiterte bleiben
 * rot mit dem Grund; die Liste springt zur ersten Karte, die Aufmerksamkeit
 * braucht. «Verwerfen» steht oben, weit weg von «Übernehmen», und lässt
 * sich 10 Sekunden lang rückgängig machen.
 *
 * Neben «n übernehmen» steht, was noch offen ist («2 Fragen offen»); ein Tipp
 * springt zur ersten betroffenen Karte. Karten mit offener Frage halten die
 * anderen nicht auf.
 *
 * Die Details-Dialoge laufen als lokale Instanzen im Entwurfsmodus (nicht
 * über `ProcurementDialogHost`) und hängen am Ende von `body`, damit sie
 * über dem Fenster bzw. der Seite liegen; auf dem Telefon als Vollbild mit
 * Scroll-Sperre (`docs/spec-erfassen.md`, 8).
 *
 * `layout="page"` (Seite `/erfassen`): Die Liste scrollt mit dem Dokument,
 * die Leiste mit «n übernehmen» klebt unten und rückt mit offener Tastatur
 * nach oben. Offene Details stehen als `?karte=` in der Adresse, damit
 * Android- und Browser-Zurück nur sie schliessen (8.2).
 */
const props = withDefaults(defineProps<{ layout?: 'dialog' | 'page' }>(), { layout: 'dialog' })
const emit = defineEmits<{ close: []; split: [] }>()

const route = useRoute()
const router = useRouter()
const onPage = computed(() => props.layout === 'page')
const { inset } = useKeyboardInset()
/** Erst ab einer Schwelle: Zoom oder ein- und ausblendende Safari-Leisten ergeben kurz ein paar Pixel. */
const keyboardUp = computed(() => keyboardLikelyUp(inset.value))

const dictation = injectDictation()
const openCardId = ref<string | null>(null)
const preview = ref<DictationExistingDuplicate | null>(null)
/** Überschrift der Vorschau; ohne: «Mögliches Duplikat von». */
const previewHeading = ref<string | undefined>(undefined)
function showPreview(duplicate: DictationExistingDuplicate, heading?: string): void {
  preview.value = duplicate
  previewHeading.value = heading
}
/** Die Prüfliste selbst: Sprungziele nur hier suchen, nie in einer zweiten Instanz. */
const root = ref<HTMLElement | null>(null)
/** Das Feld «+ Noch etwas erfassen» (nach «Neu aufteilen» steht der Text dort). */
const captureBox = ref<HTMLElement | null>(null)

const today = computed(() => localDateOf(new Date()))
const cards = computed(() => dictation.cards.value)
const shops = computed(() => dictation.shops.data.value ?? [])
const tags = computed(() => dictation.tags.data.value ?? [])
/** Was «Übernehmen» wirklich sendet; Rotes und Unbeantwortetes bleibt liegen. */
const count = computed(() => {
  const record = dictation.record.value
  return record ? commitCount(record) : 0
})
const commitLabel = computed(() => {
  if (count.value > 0) return `${count.value} übernehmen`
  return checkedCount(cards.value) > 0 ? 'Noch nichts bereit' : 'Nichts ausgewählt'
})
const now = useNow()
const askContext = computed(() => ({ now: now.value, shops: shops.value }))
const note = computed(() => {
  const record = dictation.record.value
  return record ? openNote(record, askContext.value) : null
})
const committing = computed(() => dictation.committing.value)

const groups = computed(() => {
  const record = dictation.record.value
  if (!record) return []
  const now = new Date()
  return record.sections
    .map((section) => ({
      section,
      heading: sectionHeading(section, now),
      cards: cards.value.filter((card) => card.sectionId === section.sectionId),
    }))
    .filter((group) => group.section.state === 'REVIEW' && group.cards.length > 0)
})

// ── Springen und Öffnen ───────────────────────────────────────────────────────

async function reveal(entryId: string): Promise<void> {
  openCardId.value = entryId
  await nextTick()
  root.value
    ?.querySelector(`[id="dictation-card-${entryId}"]`)
    ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/** Zu einer Karte mit offener Frage: zugeklappt, denn nur dort steht die Zeile. */
async function showQuestion(entryId: string, focus: boolean): Promise<void> {
  if (openCardId.value === entryId) openCardId.value = null
  await nextTick()
  const card = root.value?.querySelector<HTMLElement>(`[id="dictation-card-${entryId}"]`)
  if (focus) card?.querySelector<HTMLElement>(OPEN_ASK_SELECTOR)?.focus({ preventScroll: true })
  card?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function showNote(): void {
  if (note.value?.kind === 'QUESTION') void showQuestion(note.value.entryId, true)
  else if (note.value) void reveal(note.value.entryId)
}

// Nach dem Übernehmen: Eine Frage beantwortet man auf der zugeklappten Karte.
watch(
  () => dictation.focusCardId.value,
  (entryId) => {
    if (!entryId) return
    const card = cards.value.find((candidate) => candidate.entryId === entryId)
    const pending = dictation.record.value?.pendingCommit ?? []
    if (card && hasOpenQuestion(asksOf(card, pending, askContext.value))) {
      void showQuestion(entryId, false)
    } else {
      void reveal(entryId)
    }
  },
)

/** «Zahnarzt: Wie lange? 1 h.» für Vorleser, nur nach einer Antwort. */
const announcement = ref('')

/** Auf den Titel: Er sagt, welche Karte es ist. Der erste Knopf wechselte bloss die Art. */
function focusCard(entryId: string): void {
  root.value
    ?.querySelector<HTMLElement>(`[id="dictation-card-${entryId}"] [data-card-title]`)
    ?.focus()
}

// Trennen, Zusammenfassen und «Neue Aufgabe …» entfernen den gedrückten Knopf:
// Der Fokus geht zur Karte, die daraus wurde, statt verloren.
watch(
  () => dictation.landingCardId.value,
  async (entryId) => {
    if (!entryId) return
    dictation.landingCardId.value = null
    await nextTick()
    focusCard(entryId)
  },
)

function toggleOpen(entryId: string): void {
  openCardId.value = openCardId.value === entryId ? null : entryId
}

// ── Neu aufteilen, Verwerfen, Übernehmen ─────────────────────────────────────

/** Wartende Texte (und ein zurückgekehrter) unten, in der Reihenfolge des Diktierens. */
const pending = computed(() => dictation.listedSections.value)
/** Das Feld ist ausgeblendet, solange die Oberfläche sichtbar auf einen Text wartet. */
const waiting = computed(() => dictation.awaiting.value.size > 0)

// Kommt ein Text aus dem Feld in die Warteschlange, wächst die Liste darüber
// und schiebt das Feld unter den Rand; mit dem ersten Zeichen erscheinen unter
// dem Feld zudem «Entfernen» und «Aufteilen». Mit Fokus im Feld nachziehen.
watch(
  () => [pending.value.length, (dictation.draftSection.value?.text.length ?? 0) > 0] as const,
  ([count, typed], [before, typedBefore]) => {
    if (count <= before && (!typed || typedBefore)) return
    if (!captureBox.value?.contains(document.activeElement)) return
    void nextTick(() => captureBox.value?.scrollIntoView({ block: 'nearest' }))
  },
)

function resplit(sectionId: string): void {
  if (dictation.resplitBlocked.value) return
  if (!window.confirm('Deine geprüften Karten aus diesem Text gehen verloren.')) return
  if (!dictation.resplit(sectionId)) return
  // Der Text steht jetzt unten im Feld; dorthin scrollen, damit er nicht übersehen wird.
  void nextTick(() => captureBox.value?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
}

function discard(): void {
  // Während des Übernehmens nicht: Die Antwort holte das Verworfene sonst zurück.
  if (committing.value) return
  dictation.discard()
}

async function commit(): Promise<void> {
  const result = await dictation.commit()
  if (result === 'CLOSED') emit('close')
}

// ── Details-Dialoge im Entwurfsmodus ─────────────────────────────────────────

/**
 * Der Stand der Karte beim Öffnen des Dialogs. Eine Neuprüfung im
 * Hintergrund ersetzt den Entwurf der Karte; das Formular soll davon nicht
 * zurückgesetzt werden.
 */
const details = ref<{ entryId: string; draft: DictationDraft } | null>(null)
/** Der teleportierte Details-Dialog, sobald er im DOM steht. */
let detailsRoot: Element | null = null
/** Wohin der Fokus nach dem Schliessen zurückgeht («Details …»). */
let detailsReturn: HTMLElement | null = null

function openDialogs(): Element[] {
  return Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]'))
}

/**
 * Die Details-Dialoge setzen beim Öffnen keinen Fokus (`autofocus` wirkt bei
 * nachträglich eingefügten Elementen nicht). Ohne diesen Schritt bliebe er
 * auf «Details …» im verdeckten Diktat darunter: Tab liefe dort im Kreis,
 * und Enter übernähme unter dem Dialog.
 */
async function focusDetails(): Promise<void> {
  await nextTick()
  const top = topOpenDialog(openDialogs())
  if (!top || !details.value) return
  detailsRoot = top
  // Auf Touch nicht ins Feld: Die Tastatur ginge ungefragt auf und verdeckte
  // das halbe Vollbild. Dann der Dialog selbst (bzw. sein erster Knopf).
  const field = finePointer()
    ? top.querySelector<HTMLElement>(
        'input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled])',
      )
    : null
  if (field) {
    field.focus()
    return
  }
  if (top instanceof HTMLElement && top.hasAttribute('tabindex')) top.focus()
  else top.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)?.focus()
}

function openDetails(entryId: string): void {
  const card = cards.value.find((candidate) => candidate.entryId === entryId)
  if (
    !card ||
    card.draft.kind === 'UNTYPED' ||
    card.draft.kind === 'CHANGE_NOTICE' ||
    card.draft.kind === 'CHANGE'
  ) {
    return
  }
  const active = document.activeElement
  detailsReturn = active instanceof HTMLElement ? active : null
  details.value = { entryId, draft: card.draft }
  // Auf der Seite ein Eintrag in der Geschichte: Zurück schliesst nur die Details.
  if (onPage.value) void router.push({ query: { ...route.query, karte: entryId } })
  void focusDetails()
}

/** Die offene Karte in der Adresse (nur auf der Seite). */
const cardInQuery = computed(() =>
  onPage.value && typeof route.query.karte === 'string' ? route.query.karte : null,
)

// Verschwindet `karte` aus der Adresse (Android- oder Browser-Zurück) oder
// zeigt sie auf eine andere Karte (Zurück nach einem «Vorwärts» auf einen
// alten Eintrag), schliessen die Details ohne weitere Navigation.
watch(cardInQuery, (entryId) => {
  if (details.value && entryId !== details.value.entryId) finishClose()
})

/** Nach dem Schliessen zurück zu «Details …», sonst zur Karte. */
function restoreFocus(entryId: string): void {
  const target = detailsReturn
  detailsReturn = null
  detailsRoot = null
  void nextTick(() => {
    if (target?.isConnected) {
      target.focus()
      return
    }
    focusCard(entryId)
  })
}

/**
 * Escape für Aufgabe und Termin im Entwurfsmodus (die Rahmen der Besorgen-
 * Dialoge haben ihren eigenen Griff): nur, wenn der Details-Dialog oben
 * liegt, also kein Rückfrage-Dialog (Serie) darüber, und nie während einer
 * Komposition.
 */
function onDetailsKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.isComposing || !details.value) return
  const kind = details.value.draft.kind
  if (kind !== 'TASK' && kind !== 'EVENT') return
  if (!detailsRoot || topOpenDialog(openDialogs()) !== detailsRoot) return
  event.preventDefault()
  closeDetails()
}

watch(
  () => details.value !== null,
  (isOpen) => {
    if (isOpen) window.addEventListener('keydown', onDetailsKeydown)
    else window.removeEventListener('keydown', onDetailsKeydown)
  },
)
onBeforeUnmount(() => window.removeEventListener('keydown', onDetailsKeydown))

const taskDraft = computed(() =>
  details.value?.draft.kind === 'TASK' ? details.value.draft : null,
)
const eventDraft = computed(() =>
  details.value?.draft.kind === 'EVENT' ? details.value.draft : null,
)
const itemDraft = computed(() =>
  details.value?.draft.kind === 'ITEM' ? details.value.draft : null,
)
const shipmentDraft = computed(() =>
  details.value?.draft.kind === 'SHIPMENT' ? details.value.draft : null,
)

function adopt(draft: DictationCommittableDraft): void {
  const opened = details.value
  if (
    opened &&
    opened.draft.kind !== 'UNTYPED' &&
    opened.draft.kind !== 'CHANGE_NOTICE' &&
    opened.draft.kind !== 'CHANGE'
  ) {
    // Der Patch zählt gegenüber dem Stand beim Öffnen, nicht gegenüber dem
    // inzwischen neu geprüften Entwurf.
    dictation.adopt(opened.entryId, draft, opened.draft)
  }
  closeDetails()
}

/**
 * Schliessen aus dem Dialog (X, «Abbrechen», «In Prüfliste übernehmen»,
 * Escape). Steht die Karte in der Adresse, geht es einen Schritt zurück; der
 * Wächter auf `karte` schliesst dann.
 */
function closeDetails(): void {
  if (cardInQuery.value && details.value) {
    router.back()
    return
  }
  finishClose()
}

function finishClose(): void {
  const opened = details.value
  details.value = null
  if (opened) restoreFocus(opened.entryId)
}
</script>

<template>
  <div ref="root" class="flex min-h-0 flex-1 flex-col">
    <!-- Kopf: «Verwerfen» weit weg von «Übernehmen» -->
    <div class="flex items-center justify-between gap-2 pb-2">
      <h2 class="text-base font-medium">Prüfliste</h2>
      <Button
        variant="ghost"
        size="sm"
        class="text-destructive"
        :disabled="committing"
        @click="discard"
      >
        Verwerfen
      </Button>
    </div>

    <!-- Im Fenster scrollt die Liste innen, auf der Seite mit dem Dokument. -->
    <div
      class="space-y-4 pb-2"
      :class="!onPage && 'min-h-0 flex-1 overflow-y-auto overscroll-contain'"
    >
      <section
        v-for="group in groups"
        :key="group.section.sectionId"
        class="space-y-2"
        :aria-label="group.heading ?? 'Karten'"
      >
        <p v-if="group.heading" class="text-xs font-medium text-muted-foreground">
          {{ group.heading }}
        </p>
        <DictationDraftCard
          v-for="card in group.cards"
          :key="card.entryId"
          :card="card"
          :shops="shops"
          :tags="tags"
          :today="today"
          :open="openCardId === card.entryId"
          @toggle-open="toggleOpen(card.entryId)"
          @details="openDetails(card.entryId)"
          @show-duplicate="showPreview"
          @jump-to="reveal"
          @answered="announcement = $event"
        />
        <div class="flex flex-wrap items-start justify-end gap-x-2 gap-y-1">
          <DictationFlagButton
            v-if="group.section.trace?.length"
            :flagged="group.section.flagged ?? null"
            :disabled="committing"
            @change="dictation.flagSection(group.section.sectionId, $event)"
          />
          <Button
            variant="ghost"
            size="sm"
            class="text-muted-foreground"
            :disabled="dictation.resplitBlocked.value"
            @click="resplit(group.section.sectionId)"
          >
            Neu aufteilen
          </Button>
        </div>
      </section>

      <!-- Wartende Texte (Stufe 2), in der Reihenfolge des Diktierens. -->
      <DictationCapture
        v-for="section in pending"
        :key="section.sectionId"
        :section="section"
        compact
        removable
        @split="emit('split')"
      />

      <!--
        «+ Noch etwas erfassen» ist das Feld selbst, damit die Tastatur beim
        Tipp aufgeht. Es trägt auch einen Text, der neu aufgeteilt wird; eine
        einzige Instanz, damit der Fokus beim ersten Zeichen nicht verloren
        geht. Ausgeblendet, solange die Oberfläche sichtbar wartet.
      -->
      <div v-if="!waiting" ref="captureBox">
        <DictationCapture
          :section="dictation.draftSection.value"
          compact
          :removable="dictation.draftSection.value !== null"
          @split="emit('split')"
        />
      </div>
    </div>

    <!--
      Auf der Seite klebt die Leiste unten und rückt mit offener Tastatur nach
      oben («+ Noch etwas erfassen»); ohne Tastatur mit Abstand zum Home-Balken.
    -->
    <div
      class="space-y-2 border-t pt-3"
      :class="
        onPage && [
          'sticky z-10 -mx-4 bg-background px-4',
          keyboardUp ? 'pb-3' : 'pb-[calc(0.75rem+env(safe-area-inset-bottom))]',
        ]
      "
      :style="onPage ? { bottom: keyboardUp ? `${inset}px` : '0px' } : undefined"
      :data-keyboard-footer="onPage ? '' : undefined"
    >
      <p v-if="dictation.commitError.value" class="text-sm text-destructive" role="alert">
        {{ dictation.commitError.value }}
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <Button
          class="flex-1"
          size="lg"
          :disabled="count === 0"
          :loading="committing"
          @click="commit"
        >
          {{ commitLabel }}
        </Button>
        <Button
          v-if="note"
          variant="ghost"
          class="min-h-11"
          data-testid="dictation-open-note"
          @click="showNote"
        >
          {{ openNoteText(note) }}
        </Button>
      </div>
      <!-- Immer im DOM: Vorleser sagen eine Live-Region nur an, wenn sie schon da war. -->
      <p class="sr-only" role="status">{{ announcement }}</p>
    </div>
  </div>

  <Teleport to="body">
    <DictationDuplicatePreview
      v-if="preview"
      :duplicate="preview"
      :heading="previewHeading"
      @close="preview = null"
    />

    <TaskDialog
      v-if="taskDraft"
      :open="true"
      :task="null"
      :dictation-draft="taskDraft"
      @close="closeDetails"
      @adopt="adopt"
    />
    <EventDialog
      v-if="eventDraft"
      :open="true"
      :event="null"
      :dictation-draft="eventDraft"
      @close="closeDetails"
      @adopt="adopt"
    />
    <ItemDialog
      v-if="itemDraft"
      :item-id="null"
      :draft="null"
      :dictation-draft="itemDraft"
      @close="closeDetails"
      @adopt="adopt"
    />
    <ShipmentDialog
      v-if="shipmentDraft"
      :shipment-id="null"
      :draft="null"
      :dictation-draft="shipmentDraft"
      @close="closeDetails"
      @adopt="adopt"
    />
  </Teleport>
</template>
