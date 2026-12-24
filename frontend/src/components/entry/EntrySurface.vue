<script setup lang="ts">
import { ChevronLeft } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DictationPanel from '@/components/dictation/DictationPanel.vue'
import NewEntryKindPicker from '@/components/layout/NewEntryKindPicker.vue'
import { injectDictation } from '@/composables/useDictation'
import { registerDictationSurface } from '@/composables/useDictationSurface'
import { keyboardPrimed } from '@/composables/useKeyboardHandoff'
import { finePointer } from '@/composables/useModalFocus'
import { showNotice } from '@/composables/useNotices'
import {
  ENTRY_LABELS,
  ENTRY_SLUGS,
  ENTRY_TABS,
  availableKind,
  dialogInputsFor,
  entryTabId,
  isFormKind,
  tabOf,
  textOnLeave,
  type DialogInputs,
  type EntryKind,
  type EntryTab,
  type NewEntryContext,
  type NewEntryKind,
} from '@/lib/new-entry'
import { dictationTabVisible, focusTarget as fieldIn } from '@/lib/quick-capture'
import EntryForm from './EntryForm.vue'
import ManualKindChooser from './ManualKindChooser.vue'

/**
 * Erfassen: Reiter und Inhalt, ein Zustand (`docs/spec-erfassen.md`, 3.3,
 * 5.6, 6 und 20).
 *
 * Dieselbe Oberfläche im Fenster «Neu erfassen» (`surface="dialog"`, ab
 * `md`) und auf der Seite `/erfassen` (`surface="page"`, Handy). Zwei
 * Reiter, das Diktat zuerst:
 *
 * - **Diktat** (Vorgabe): `DictationPanel` (Feld mit Mikrofon und wartende
 *   Texte, mit Karten die Prüfliste). Der Reiter ist nur da, wenn
 *   `dictationTabVisible` gilt; sonst fällt eine Vorauswahl «Diktat» auf die
 *   Auswahl unter «Manuell» zurück, und die Reiter verschwinden ganz.
 * - **Manuell:** zuerst die Auswahl Termin · Aufgabe · Besorgung · Sendung
 *   (`ManualKindChooser`), dann das volle Formular der Art (eingebettet) mit
 *   «‹ Andere Art» zurück zur Auswahl. Ein Einstieg mit einer Formular-Art
 *   öffnet gleich das Formular.
 *
 * Beim Wechsel wandert der Titel mit (`textOnLeave`), aber Diktat-Text und
 * Titel vermischen sich nie: Die Oberfläche merkt sich den Titel neben dem
 * Diktat. Angelegt wird erst beim Speichern bzw. «Anlegen». Eine Art wird
 * nicht gemerkt; jedes Öffnen beginnt beim Diktat (oder beim Einstieg).
 *
 * `close`: abgebrochen, nichts angelegt. `done`: etwas angelegt bzw. die
 * Prüfliste übernommen. Die Oberfläche meldet sich als die eine
 * Diktat-Oberfläche an (`useDictationSurface`).
 */
const props = defineProps<{
  surface: 'dialog' | 'page'
  initialKind: EntryKind
  context: NewEntryContext
  /** Seite: Kopf (Slot `vorne`) und Reiter kleben oben. */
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
/** Die zuletzt offene Formular-Art: Dorthin geht der Fokus in der Auswahl zurück. */
const lastForm = ref<NewEntryKind | null>(null)
/** Nur beim Start und beim Wechsel neu gebaut, nie im Template. */
const formInputs = shallowRef<DialogInputs | null>(null)
/** Jeder Wechsel hängt ein frisches Formular ein. */
const formKey = ref(0)
/** Das eingebettete Formular hat angelegt (`saved` kommt vor `close`). */
let formSaved = false

const formRef = ref<InstanceType<typeof EntryForm> | null>(null)
const pickerRef = ref<InstanceType<typeof NewEntryKindPicker> | null>(null)
const chooserRef = ref<InstanceType<typeof ManualKindChooser> | null>(null)
const contentRoot = ref<HTMLElement | null>(null)
const backButton = ref<HTMLButtonElement | null>(null)

const dictationVisible = computed(() =>
  dictationTabVisible({
    enabled: dictation.status.data.value?.enabled,
    hasCards: dictation.hasCards.value,
    hasText: dictation.hasText.value,
    statusPending: dictation.status.isPending.value,
    statusFailed: dictation.status.isError.value,
    // Fest: Begann die Oberfläche beim Diktat, bleibt der Reiter, solange der Stand lädt.
    lastMode: props.initialKind,
  }),
)
const activeKind = computed<EntryKind>(() => availableKind(kind.value, dictationVisible.value))
const activeTab = computed<EntryTab>(() => tabOf(activeKind.value))
const activeForm = computed<NewEntryKind | null>(() =>
  isFormKind(activeKind.value) ? activeKind.value : null,
)
const visibleTabs = computed<EntryTab[]>(() =>
  ENTRY_TABS.filter((tab) => tab !== 'dictation' || dictationVisible.value),
)
/** Nur «Manuell» übrig (kein Diktat): keine Reiter, gleich die Auswahl. */
const showTabs = computed(() => visibleTabs.value.length > 1)

/** Speichern oder Übernehmen läuft: kein Wechsel, kein Schliessen. */
const busy = computed(() => (formRef.value?.isSaving() ?? false) || dictation.committing.value)

{
  const start = activeKind.value
  if (isFormKind(start)) setForm(dialogInputsFor(start, props.context, ''))
}

/*
 * Verschwindet der Reiter «Diktat» (Text entfernt, Karten verworfen, Diktat
 * ausgeschaltet), zeigt die Oberfläche still die Auswahl unter «Manuell»
 * (`kind` bleibt «Diktat», damit der Reiter zurückkommt, wenn er wieder
 * erscheint). Ein Formular hängt dabei nie ein: Die Auswahl hat keins.
 */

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
 * (`docs/spec-erfassen.md`, 9.2 und 21): Diktat ohne Karten das Textfeld,
 * aber nur mit feinem Zeiger (auf dem Handy ginge sonst die Tastatur auf und
 * verdeckte Mikrofon und «Aufteilen»); in der
 * Auswahl mit feinem Zeiger der Knopf der zuletzt offenen (sonst ersten)
 * Art; im Formular das erste Feld, aber nur mit feinem Zeiger oder wenn der
 * Stellvertreter die Tastatur hält. `null`: die Überschrift.
 */
function focusTarget(): HTMLElement | null {
  const root = contentRoot.value
  if (!root) return null
  if (activeKind.value === 'dictation') {
    return dictation.hasCards.value || !finePointer() ? null : fieldIn(root)
  }
  if (activeKind.value === 'manual') {
    return finePointer() ? (chooserRef.value?.button(lastForm.value) ?? null) : null
  }
  return finePointer() || keyboardPrimed() ? formField() : null
}

// ── Wechsel ──────────────────────────────────────────────────────────────────

/**
 * Wohin der Fokus nach dem Wechsel geht: `tabs` auf den gewählten Reiter
 * (mit Enter oder Leertaste gewählt), `content` in den neuen Inhalt (nur
 * mit feinem Zeiger, sonst ginge auf dem Handy die Tastatur auf), `chooser`
 * in jedem Fall auf den Knopf der verlassenen Art (zurück zur Auswahl).
 */
type FocusAfter = 'tabs' | 'content' | 'chooser'

async function switchTo(next: EntryKind, focus: FocusAfter): Promise<void> {
  if (next === activeKind.value || busy.value) return
  const leaving = activeKind.value
  const kept = textOnLeave(leaving, { formTitle: formRef.value?.entryTitle() ?? '' })
  if (kept !== null) entryText.value = kept
  if (isFormKind(leaving)) lastForm.value = leaving
  // Ein anderer Reiter blendet das Feld aus: eine laufende Aufnahme beenden.
  if (leaving === 'dictation') dictation.voice.stop()
  kind.value = next
  setForm(isFormKind(next) ? dialogInputsFor(next, props.context, entryText.value) : null)
  if (next === 'dictation') void dictation.reopen()
  await nextTick()
  if (focus === 'tabs') pickerRef.value?.focusSelected()
  else if (focus === 'chooser') chooserRef.value?.button(lastForm.value)?.focus()
  else if (finePointer()) focusTarget()?.focus()
  keepFocusInside()
}

/**
 * Der getippte Knopf (Auswahl, Reiter) ist ausgehängt und der Fokus läge auf
 * `body`: Bildschirmleser sprängen an den Seitenanfang. Dann auf ein
 * Element ohne Tastatur: im Formular «‹ Andere Art», in der Auswahl deren
 * Knopf, sonst den gewählten Reiter.
 */
function keepFocusInside(): void {
  const active = document.activeElement
  if (active && active !== document.body && active.isConnected) return
  const target =
    backButton.value ??
    (activeKind.value === 'manual' ? chooserRef.value?.button(lastForm.value) : null)
  if (target) target.focus({ preventScroll: true })
  else pickerRef.value?.focusSelected()
}

/** Ein Reiter: das Diktat oder die Auswahl unter «Manuell». */
function onTab(tab: EntryTab, keyboard: boolean): void {
  void switchTo(tab === 'dictation' ? 'dictation' : 'manual', keyboard ? 'tabs' : 'content')
}

function onChoose(next: NewEntryKind): void {
  void switchTo(next, 'content')
}

function backToChooser(): void {
  void switchTo('manual', 'chooser')
}

// ── Anlegen ──────────────────────────────────────────────────────────────────

function onFormSaved(saved: NewEntryKind, title: string): void {
  formSaved = true
  if (saved === 'task') showNotice('Aufgabe angelegt', title)
}

function onFormClose(): void {
  const saved = formSaved
  formSaved = false
  if (saved) emit('done')
  else emit('close')
}

// ── Diktat-Oberfläche und Adresse ────────────────────────────────────────────

const unregisterSurface = registerDictationSurface({
  showDictation: () => {
    if (busy.value) return
    if (activeKind.value === 'dictation') void dictation.reopen()
    else void switchTo('dictation', 'content')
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
  /** Feste Höhe im Fenster: Diktat, Auswahl und Formulare haben sie immer. */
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
      <div v-if="showTabs" class="px-4">
        <NewEntryKindPicker
          ref="pickerRef"
          :model-value="activeTab"
          :panel-id="panelId"
          :tabs="visibleTabs"
          :disabled="busy"
          @select="onTab"
        />
      </div>
      <div v-else class="border-b" />
    </div>

    <div
      :id="panelId"
      ref="contentRoot"
      :class="contentClass"
      :role="showTabs ? 'tabpanel' : undefined"
      :aria-labelledby="showTabs ? entryTabId(panelId, activeTab) : undefined"
      data-testid="entry-content"
    >
      <DictationPanel
        v-if="activeKind === 'dictation'"
        :layout="surface"
        @close="emit('close')"
        @done="emit('done')"
      />

      <ManualKindChooser
        v-else-if="activeKind === 'manual'"
        ref="chooserRef"
        :disabled="busy"
        @select="onChoose"
      />

      <template v-else-if="formInputs && activeForm">
        <!-- Zurück zur Auswahl; das Diktat bleibt oben als Reiter erreichbar. -->
        <div class="-mt-1 mb-3 flex items-center gap-2">
          <button
            ref="backButton"
            type="button"
            class="-ml-2 flex h-11 items-center gap-1 rounded-md pl-1 pr-3 text-sm text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60 sm:h-9"
            :disabled="busy"
            data-testid="manual-back"
            @click="backToChooser"
          >
            <ChevronLeft class="size-4" aria-hidden="true" />
            Andere Art
          </button>
          <span class="text-sm font-medium" data-testid="manual-kind-label">
            {{ ENTRY_LABELS[activeForm] }}
          </span>
        </div>
        <EntryForm
          :key="formKey"
          ref="formRef"
          :inputs="formInputs"
          @saved="onFormSaved"
          @close="onFormClose"
        />
      </template>
    </div>
  </div>
</template>
