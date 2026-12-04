<script setup lang="ts">
import {
  localDateOf,
  type DictationCommittableDraft,
  type DictationDraft,
  type DictationExistingDuplicate,
} from '@planner/shared'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import EventDialog from '@/components/event/EventDialog.vue'
import ItemDialog from '@/components/procurement/ItemDialog.vue'
import ShipmentDialog from '@/components/procurement/ShipmentDialog.vue'
import TaskDialog from '@/components/task/TaskDialog.vue'
import Button from '@/components/ui/Button.vue'
import { injectDictation } from '@/composables/useDictation'
import { checkedCount, sectionHeading } from '@/lib/dictation-review'
import { FOCUSABLE_SELECTOR, topOpenDialog } from '@/lib/focus-trap'
import DictationCapture from './DictationCapture.vue'
import DictationDraftCard from './DictationDraftCard.vue'
import DictationDuplicatePreview from './DictationDuplicatePreview.vue'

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
 * Die Details-Dialoge laufen als lokale Instanzen im Entwurfsmodus (nicht
 * über `ProcurementDialogHost`) und hängen am Ende von `body`, damit sie
 * über dem Blatt liegen.
 */
const emit = defineEmits<{ close: [] }>()

const dictation = injectDictation()
const openCardId = ref<string | null>(null)
const preview = ref<DictationExistingDuplicate | null>(null)
/** Die Prüfliste selbst: Sprungziele nur hier suchen, nie in einer zweiten Instanz. */
const root = ref<HTMLElement | null>(null)
/** Das Feld «+ Noch etwas diktieren» (nach «Neu aufteilen» steht der Text dort). */
const captureBox = ref<HTMLElement | null>(null)

const today = computed(() => localDateOf(new Date()))
const cards = computed(() => dictation.cards.value)
const shops = computed(() => dictation.shops.data.value ?? [])
const tags = computed(() => dictation.tags.data.value ?? [])
const count = computed(() => checkedCount(cards.value))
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

watch(
  () => dictation.focusCardId.value,
  (entryId) => {
    if (entryId) void reveal(entryId)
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
  if (!window.confirm('Deine geprüften Karten aus diesem Diktat gehen verloren.')) return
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
  const field = top.querySelector<HTMLElement>(
    'input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled])',
  )
  ;(field ?? top.querySelector<HTMLElement>(FOCUSABLE_SELECTOR))?.focus()
}

function openDetails(entryId: string): void {
  const card = cards.value.find((candidate) => candidate.entryId === entryId)
  if (!card || card.draft.kind === 'UNTYPED' || card.draft.kind === 'CHANGE_NOTICE') return
  const active = document.activeElement
  detailsReturn = active instanceof HTMLElement ? active : null
  details.value = { entryId, draft: card.draft }
  void focusDetails()
}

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
    root.value?.querySelector<HTMLElement>(`[id="dictation-card-${entryId}"] button`)?.focus()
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
  if (opened && opened.draft.kind !== 'UNTYPED' && opened.draft.kind !== 'CHANGE_NOTICE') {
    // Der Patch zählt gegenüber dem Stand beim Öffnen, nicht gegenüber dem
    // inzwischen neu geprüften Entwurf.
    dictation.adopt(opened.entryId, draft, opened.draft)
  }
  closeDetails()
}

function closeDetails(): void {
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

    <div class="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pb-2">
      <section
        v-for="group in groups"
        :key="group.section.sectionId"
        class="space-y-2"
        :aria-label="group.heading ?? 'Diktat'"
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
          @show-duplicate="preview = $event"
          @jump-to="reveal"
        />
        <div class="flex justify-end">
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
      />

      <!--
        «+ Noch etwas diktieren» ist das Feld selbst, damit die Tastatur beim
        Tipp aufgeht. Es trägt auch einen Text, der neu aufgeteilt wird; eine
        einzige Instanz, damit der Fokus beim ersten Zeichen nicht verloren
        geht. Ausgeblendet, solange die Oberfläche sichtbar wartet.
      -->
      <div v-if="!waiting" ref="captureBox">
        <DictationCapture
          :section="dictation.draftSection.value"
          compact
          :removable="dictation.draftSection.value !== null"
        />
      </div>
    </div>

    <div class="space-y-2 border-t pt-3">
      <p v-if="dictation.commitError.value" class="text-sm text-destructive" role="alert">
        {{ dictation.commitError.value }}
      </p>
      <Button
        class="w-full"
        size="lg"
        :disabled="count === 0"
        :loading="committing"
        @click="commit"
      >
        {{ count > 0 ? `${count} übernehmen` : 'Nichts ausgewählt' }}
      </Button>
    </div>
  </div>

  <Teleport to="body">
    <DictationDuplicatePreview v-if="preview" :duplicate="preview" @close="preview = null" />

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
