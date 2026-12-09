<script setup lang="ts">
import { localDateOf } from '@planner/shared'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DictationPanel from '@/components/dictation/DictationPanel.vue'
import NewEntryKindPicker from '@/components/layout/NewEntryKindPicker.vue'
import Button from '@/components/ui/Button.vue'
import { injectDictation } from '@/composables/useDictation'
import { registerDictationSurface } from '@/composables/useDictationSurface'
import { keyboardPrimed } from '@/composables/useKeyboardHandoff'
import { keyboardLikelyUp, useKeyboardInset } from '@/composables/useKeyboardInset'
import { finePointer } from '@/composables/useModalFocus'
import { rememberKind } from '@/composables/useNewEntry'
import { showNotice } from '@/composables/useNotices'
import { useShorthandCapture } from '@/composables/useShorthandCapture'
import {
  ENTRY_KINDS,
  ENTRY_SLUGS,
  availableKind,
  dialogInputsFor,
  entryTabId,
  isShorthandKind,
  textOnLeave,
  type DialogInputs,
  type EntryKind,
  type NewEntryContext,
  type NewEntryKind,
  type ShorthandKind,
} from '@/lib/new-entry'
import {
  dictationTabVisible,
  focusTarget as fieldIn,
  itemExpansion,
  shipmentExpansion,
} from '@/lib/quick-capture'
import EntryForm from './EntryForm.vue'
import ShorthandLine from './ShorthandLine.vue'

/**
 * Erfassen: Umschalter und Inhalt, ein Zustand (`docs/spec-erfassen.md`,
 * 3.3, 5.6 und 6).
 *
 * Dieselbe Oberfläche im Fenster «Neu erfassen» (`surface="dialog"`, ab
 * `md`) und auf der Seite `/erfassen` (`surface="page"`, Handy):
 *
 * - **Diktat:** `DictationPanel` (Feld mit Mikrofon und wartende Texte, mit
 *   Karten die Prüfliste). Der Reiter ist nur da, wenn `dictationTabVisible`
 *   gilt; sonst fällt eine Vorauswahl «Diktat» auf «Aufgabe» zurück.
 * - **Termin:** das volle Formular (eingebettet).
 * - **Aufgabe, Besorgung, Sendung:** «Kurzschrift + mehr» — oben die Zeile
 *   mit Vorschau, «Mehr Felder» klappt das volle Formular auf und übernimmt
 *   das Erkannte. Aufgeklappt ist das Formular die einzige Quelle; die
 *   Zeile ist ausgeblendet, ihr Text bleibt aber stehen und kommt beim
 *   Zuklappen unverändert zurück.
 *
 * Beim Wechsel der Art wandert der Titel mit (`textOnLeave`), aber
 * Diktat-Text und Titel vermischen sich nie: Die Oberfläche merkt sich den
 * Titel neben dem Diktat. Angelegt wird erst beim Speichern bzw. «Anlegen»;
 * «zuletzt genutzt» zählt erst dann (beim Diktat: «Aufteilen»).
 *
 * `close`: abgebrochen, nichts angelegt. `done`: etwas angelegt bzw. die
 * Prüfliste übernommen. Die Oberfläche meldet sich als die eine
 * Diktat-Oberfläche an (`useDictationSurface`).
 */
const props = defineProps<{
  surface: 'dialog' | 'page'
  initialKind: EntryKind
  context: NewEntryContext
  /** Seite: Kopf (Slot `vorne`) und Umschalter kleben oben. */
  stickyHead?: boolean
}>()
const emit = defineEmits<{ close: []; done: [] }>()

const dictation = injectDictation()
const route = useRoute()
const router = useRouter()
const shorthand = useShorthandCapture(() => props.context)
const { inset } = useKeyboardInset()
const formId = useId()
const panelId = useId()

// ── Zustand ──────────────────────────────────────────────────────────────────

const kind = ref<EntryKind>(props.initialKind)
const expanded = ref(false)
const lineText = ref('')
/** Der zuletzt gemerkte Titel ausserhalb des Diktats. */
const entryText = ref('')
/** Nur beim Aufklappen und beim Wechsel neu gebaut, nie im Template. */
const formInputs = shallowRef<DialogInputs | null>(null)
/** Jedes Aufklappen hängt ein frisches Formular ein. */
const formKey = ref(0)
/** Hinweise beim Aufklappen (nicht übernommene Läden, Fehler der Kurzschrift). */
const notes = ref<string[]>([])
/** Das eingebettete Formular hat angelegt (`saved` kommt vor `close`). */
let formSaved = false

const formRef = ref<InstanceType<typeof EntryForm> | null>(null)
const lineRef = ref<InstanceType<typeof ShorthandLine> | null>(null)
const pickerRef = ref<InstanceType<typeof NewEntryKindPicker> | null>(null)
const contentRoot = ref<HTMLElement | null>(null)
const collapseBox = ref<HTMLElement | null>(null)

const dictationVisible = computed(() =>
  dictationTabVisible({
    enabled: dictation.status.data.value?.enabled,
    hasCards: dictation.hasCards.value,
    hasText: dictation.hasText.value,
    statusPending: dictation.status.isPending.value,
    statusFailed: dictation.status.isError.value,
    lastMode: kind.value,
  }),
)
const activeKind = computed<EntryKind>(() => availableKind(kind.value, dictationVisible.value))
const visibleKinds = computed<EntryKind[]>(() =>
  ENTRY_KINDS.filter((candidate) => candidate !== 'dictation' || dictationVisible.value),
)
const shorthandKind = computed<ShorthandKind | null>(() =>
  isShorthandKind(activeKind.value) ? activeKind.value : null,
)

/** Speichern oder Übernehmen läuft: kein Wechsel, kein Zuklappen, kein Schliessen. */
const busy = computed(
  () =>
    (formRef.value?.isSaving() ?? false) || shorthand.pending.value || dictation.committing.value,
)

/** Fester Höhe im Fenster: Diktat, Termin und aufgeklappte Formulare. */
const tall = computed(
  () =>
    activeKind.value === 'dictation' ||
    activeKind.value === 'event' ||
    (shorthandKind.value !== null && expanded.value),
)

if (activeKind.value === 'event') setForm(dialogInputsFor('event', props.context, ''))

/*
 * Die Art kann auch ohne `switchTo` wechseln: Verschwindet der Reiter
 * «Diktat» (Text entfernt, Karten verworfen, Diktat ausgeschaltet), fällt die
 * Ansicht still auf «Aufgabe» zurück (`kind` bleibt «Diktat», damit der
 * Reiter zurückkommt, wenn er wieder erscheint). Dann den Inhalt der
 * Aufgabe herrichten wie bei einem Wechsel; sonst stünde «Weniger Felder»
 * ohne Formular da (beim Wechsel ins Diktat war das Formular weggeräumt).
 */
watch(activeKind, (next) => {
  if (next === kind.value) {
    if (next === 'dictation') setForm(null)
    return
  }
  if (!isShorthandKind(next)) return
  lineText.value = entryText.value
  notes.value = []
  setForm(expanded.value ? dialogInputsFor(next, props.context, entryText.value) : null)
})

function setForm(inputs: DialogInputs | null): void {
  formInputs.value = inputs
  if (inputs) formKey.value += 1
}

// ── Fokus ────────────────────────────────────────────────────────────────────

/** Das erste Feld des eingebetteten Formulars (Titel bzw. Name). */
function formField(): HTMLElement | null {
  return contentRoot.value?.querySelector<HTMLElement>('[autofocus]') ?? null
}

/**
 * Das Feld für den ersten Fokus, ohne selbst zu fokussieren
 * (`docs/spec-erfassen.md`, 9.2): Diktat ohne Karten das Textfeld, die
 * Zeile, sonst das erste Feld des Formulars, aber nur mit feinem Zeiger
 * oder wenn der Stellvertreter die Tastatur hält. `null`: die Überschrift.
 */
function focusTarget(): HTMLElement | null {
  const root = contentRoot.value
  if (!root) return null
  if (activeKind.value === 'dictation') return dictation.hasCards.value ? null : fieldIn(root)
  if (shorthandKind.value && !expanded.value) return lineRef.value?.input() ?? null
  return finePointer() || keyboardPrimed() ? formField() : null
}

// ── Wechsel der Art ──────────────────────────────────────────────────────────

async function switchTo(next: EntryKind, keyboard: boolean): Promise<void> {
  if (next === activeKind.value || busy.value) return
  const leaving = activeKind.value
  const kept = textOnLeave(leaving, {
    expanded: expanded.value,
    lineText: lineText.value,
    formTitle: formRef.value?.entryTitle() ?? '',
  })
  if (kept !== null) entryText.value = kept
  // Ein anderer Reiter blendet das Feld aus: eine laufende Aufnahme beenden.
  if (leaving === 'dictation') dictation.voice.stop()
  shorthand.error.value = ''
  notes.value = []
  kind.value = next
  if (next === 'dictation') {
    setForm(null)
    void dictation.reopen()
  } else if (next === 'event') {
    setForm(dialogInputsFor('event', props.context, entryText.value))
  } else {
    lineText.value = entryText.value
    setForm(expanded.value ? dialogInputsFor(next, props.context, entryText.value) : null)
  }
  await nextTick()
  if (keyboard) pickerRef.value?.focusSelected()
  else if (finePointer()) focusTarget()?.focus()
}

// ── «Mehr Felder» und «Weniger Felder» ───────────────────────────────────────

function expansionFor(
  target: ShorthandKind,
  text: string,
): { inputs: DialogInputs; notes: string[] } {
  const today = localDateOf(new Date())
  if (target === 'item') {
    const result = itemExpansion(text, today, shorthand.shops.value)
    return { inputs: { kind: 'item', draft: result.draft }, notes: result.notes }
  }
  if (target === 'shipment') {
    const result = shipmentExpansion(text, today, shorthand.shops.value, new Date())
    return { inputs: { kind: 'shipment', draft: result.draft }, notes: result.notes }
  }
  return { inputs: dialogInputsFor('task', props.context, text), notes: [] }
}

async function expand(): Promise<void> {
  const target = shorthandKind.value
  if (!target || busy.value) return
  shorthand.error.value = ''
  const result = expansionFor(target, lineText.value)
  setForm(result.inputs)
  notes.value = result.notes
  expanded.value = true
  await nextTick()
  // Mit Maus oder offener Tastatur gleich ins Formular, sonst auf «Weniger Felder».
  const field = finePointer() || keyboardLikelyUp(inset.value) ? formField() : null
  ;(field ?? collapseBox.value?.querySelector<HTMLElement>('button'))?.focus()
}

async function collapse(): Promise<void> {
  if (busy.value) return
  if (formRef.value?.isDirty() && !window.confirm('Die Angaben im Formular gehen verloren.')) {
    return
  }
  expanded.value = false
  setForm(null)
  notes.value = []
  await nextTick()
  lineRef.value?.input()?.focus()
}

// ── Anlegen ──────────────────────────────────────────────────────────────────

async function submitLine(): Promise<void> {
  const target = shorthandKind.value
  if (!target) return
  if (!(await shorthand.capture(target, lineText.value))) return
  rememberKind(target)
  lineText.value = ''
  emit('done')
}

function onFormSaved(saved: NewEntryKind, title: string): void {
  formSaved = true
  rememberKind(saved)
  if (saved === 'task') showNotice('Aufgabe angelegt', title)
}

function onFormClose(): void {
  const saved = formSaved
  formSaved = false
  if (saved) emit('done')
  else emit('close')
}

/** Ein Text ging ans Aufteilen: Das Diktat ist «zuletzt genutzt». */
function onSplit(): void {
  rememberKind('dictation')
}

// ── Diktat-Oberfläche und Adresse ────────────────────────────────────────────

const unregisterSurface = registerDictationSurface({
  showDictation: () => {
    if (busy.value) return
    if (activeKind.value === 'dictation') void dictation.reopen()
    else void switchTo('dictation', false)
  },
  isShowingDictation: () => activeKind.value === 'dictation',
})

onMounted(() => {
  if (activeKind.value === 'dictation') void dictation.reopen()
})

// Auf der Seite steht die Art in der Adresse: Ein Neuladen zeigt dieselbe.
watch(activeKind, (next) => {
  if (props.surface !== 'page' || route.name !== 'erfassen') return
  if (route.query.art === ENTRY_SLUGS[next]) return
  void router.replace({ query: { ...route.query, art: ENTRY_SLUGS[next] } })
})

onBeforeUnmount(() => {
  unregisterSurface()
  // Eine laufende Aufnahme sauber beenden; ihr Text landet trotzdem im Abschnitt.
  dictation.voice.stop()
  void dictation.flush()
})

const contentClass = computed(() => {
  if (props.surface === 'page') {
    return 'flex flex-1 flex-col px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]'
  }
  return activeKind.value === 'dictation'
    ? 'flex min-h-0 flex-1 flex-col p-4'
    : 'min-h-0 flex-1 overflow-y-auto overscroll-contain p-4'
})

defineExpose({
  focusTarget,
  busy: (): boolean => busy.value,
  tall: (): boolean => tall.value,
  /** Ändert sich, wenn der Inhalt ausgetauscht wird (für den Fokus-Rückfall). */
  shape: (): string => `${activeKind.value}:${expanded.value}:${formKey.value}`,
})
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div
      :class="
        stickyHead
          ? 'sticky top-0 z-30 bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur'
          : 'shrink-0'
      "
    >
      <slot name="vorne" />
      <div class="px-2 sm:px-4">
        <NewEntryKindPicker
          ref="pickerRef"
          :model-value="activeKind"
          :panel-id="panelId"
          :kinds="visibleKinds"
          :disabled="busy"
          @select="switchTo"
        />
      </div>
    </div>

    <div
      :id="panelId"
      ref="contentRoot"
      :class="contentClass"
      role="tabpanel"
      :aria-labelledby="entryTabId(panelId, activeKind)"
      data-testid="entry-content"
    >
      <DictationPanel
        v-if="activeKind === 'dictation'"
        :layout="surface"
        @close="emit('close')"
        @done="emit('done')"
        @split="onSplit"
      />

      <EntryForm
        v-else-if="activeKind === 'event' && formInputs"
        :key="formKey"
        ref="formRef"
        :inputs="formInputs"
        @saved="onFormSaved"
        @close="onFormClose"
      />

      <template v-else-if="shorthandKind">
        <ShorthandLine
          v-if="!expanded"
          ref="lineRef"
          v-model="lineText"
          :kind="shorthandKind"
          :shops="shorthand.shops.value"
          :error="shorthand.error.value"
          :pending="shorthand.pending.value"
          :controls="formId"
          @submit="submitLine"
          @expand="expand"
        />
        <div v-else class="space-y-3">
          <div ref="collapseBox" class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <Button
              variant="outline"
              size="sm"
              aria-expanded="true"
              :aria-controls="formId"
              :disabled="busy"
              data-testid="shorthand-collapse"
              @click="collapse"
            >
              Weniger Felder
            </Button>
            <p
              v-if="lineText.trim()"
              class="min-w-0 flex-1 truncate text-xs text-muted-foreground"
              :title="lineText"
            >
              Kurzschrift: ‹{{ lineText.trim() }}›
            </p>
          </div>
          <ul v-if="notes.length" class="space-y-1 text-sm text-muted-foreground" role="note">
            <li v-for="note in notes" :key="note">{{ note }}</li>
          </ul>
          <div :id="formId">
            <EntryForm
              v-if="formInputs"
              :key="formKey"
              ref="formRef"
              :inputs="formInputs"
              @saved="onFormSaved"
              @close="onFormClose"
            />
          </div>
        </div>
      </template>
    </div>
  </div>
</template>
