<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DictationPanel from '@/components/dictation/DictationPanel.vue'
import NewEntryKindPicker from '@/components/layout/NewEntryKindPicker.vue'
import { injectDictation } from '@/composables/useDictation'
import { registerDictationSurface } from '@/composables/useDictationSurface'
import { keyboardPrimed } from '@/composables/useKeyboardHandoff'
import { finePointer } from '@/composables/useModalFocus'
import { rememberKind } from '@/composables/useNewEntry'
import { showNotice } from '@/composables/useNotices'
import {
  ENTRY_KINDS,
  ENTRY_SLUGS,
  availableKind,
  dialogInputsFor,
  entryTabId,
  textOnLeave,
  type DialogInputs,
  type EntryKind,
  type NewEntryContext,
  type NewEntryKind,
} from '@/lib/new-entry'
import { dictationTabVisible, focusTarget as fieldIn } from '@/lib/quick-capture'
import EntryForm from './EntryForm.vue'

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
 * - **Termin, Aufgabe, Besorgung, Sendung:** immer das volle Formular
 *   (eingebettet). Eine Kurzschrift-Zeile gibt es nicht mehr; Schnelles
 *   erfasst das Diktat (`docs/spec-diktat-aendern.md`, Paket K).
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
const panelId = useId()

// ── Zustand ──────────────────────────────────────────────────────────────────

const kind = ref<EntryKind>(props.initialKind)
/** Der zuletzt gemerkte Titel ausserhalb des Diktats. */
const entryText = ref('')
/** Nur beim Start und beim Wechsel neu gebaut, nie im Template. */
const formInputs = shallowRef<DialogInputs | null>(null)
/** Jeder Wechsel hängt ein frisches Formular ein. */
const formKey = ref(0)
/** Das eingebettete Formular hat angelegt (`saved` kommt vor `close`). */
let formSaved = false

const formRef = ref<InstanceType<typeof EntryForm> | null>(null)
const pickerRef = ref<InstanceType<typeof NewEntryKindPicker> | null>(null)
const contentRoot = ref<HTMLElement | null>(null)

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

/** Speichern oder Übernehmen läuft: kein Wechsel, kein Schliessen. */
const busy = computed(() => (formRef.value?.isSaving() ?? false) || dictation.committing.value)

{
  const start = activeKind.value
  if (start !== 'dictation') setForm(dialogInputsFor(start, props.context, ''))
}

/*
 * Die Art kann auch ohne `switchTo` wechseln: Verschwindet der Reiter
 * «Diktat» (Text entfernt, Karten verworfen, Diktat ausgeschaltet), fällt die
 * Ansicht still auf «Aufgabe» zurück (`kind` bleibt «Diktat», damit der
 * Reiter zurückkommt, wenn er wieder erscheint). Dann das Formular der
 * Aufgabe einhängen wie bei einem Wechsel (beim Wechsel ins Diktat war das
 * Formular weggeräumt).
 */
watch(activeKind, (next) => {
  if (next === kind.value) {
    if (next === 'dictation') setForm(null)
    return
  }
  if (next === 'dictation') return
  setForm(dialogInputsFor(next, props.context, entryText.value))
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
 * (`docs/spec-erfassen.md`, 9.2): Diktat ohne Karten das Textfeld, sonst
 * das erste Feld des Formulars, aber nur mit feinem Zeiger oder wenn der
 * Stellvertreter die Tastatur hält. `null`: die Überschrift.
 */
function focusTarget(): HTMLElement | null {
  const root = contentRoot.value
  if (!root) return null
  if (activeKind.value === 'dictation') return dictation.hasCards.value ? null : fieldIn(root)
  return finePointer() || keyboardPrimed() ? formField() : null
}

// ── Wechsel der Art ──────────────────────────────────────────────────────────

async function switchTo(next: EntryKind, keyboard: boolean): Promise<void> {
  if (next === activeKind.value || busy.value) return
  const leaving = activeKind.value
  const kept = textOnLeave(leaving, { formTitle: formRef.value?.entryTitle() ?? '' })
  if (kept !== null) entryText.value = kept
  // Ein anderer Reiter blendet das Feld aus: eine laufende Aufnahme beenden.
  if (leaving === 'dictation') dictation.voice.stop()
  kind.value = next
  if (next === 'dictation') {
    setForm(null)
    void dictation.reopen()
  } else {
    setForm(dialogInputsFor(next, props.context, entryText.value))
  }
  await nextTick()
  if (keyboard) pickerRef.value?.focusSelected()
  else if (finePointer()) focusTarget()?.focus()
}

// ── Anlegen ──────────────────────────────────────────────────────────────────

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
  /** Feste Höhe im Fenster: Diktat und Formulare haben sie immer. */
  tall: (): boolean => true,
  /** Ändert sich, wenn der Inhalt ausgetauscht wird (für den Fokus-Rückfall). */
  shape: (): string => `${activeKind.value}:${formKey.value}`,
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
        v-else-if="formInputs"
        :key="formKey"
        ref="formRef"
        :inputs="formInputs"
        @saved="onFormSaved"
        @close="onFormClose"
      />
    </div>
  </div>
</template>
