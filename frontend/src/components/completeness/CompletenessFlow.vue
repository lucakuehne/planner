<script setup lang="ts">
import {
  DEADLINE_QUICK_ANSWERS,
  DEADLINE_QUICK_LABELS,
  DURATION_QUICK_MINUTES,
  SERIES_DEADLINE_OFFSETS,
  localDateOf,
  quickDeadlineDate,
  seriesDeadlineLabel,
  type CompletenessEntryDto,
  type CompletenessField,
  type DeadlineQuickAnswer,
} from '@planner/shared'
import { ChevronLeft, ChevronRight, Repeat, X } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue'
import {
  useCompletenessQueue,
  useEvent,
  useTask,
  useUpdateEvent,
  useUpdateProcurementItem,
  useUndoDictation,
  useUpdateTask,
} from '@/api/queries'
import CompletenessPlaceAnswer from '@/components/completeness/CompletenessPlaceAnswer.vue'
import CompletenessVoiceAnswer from '@/components/completeness/CompletenessVoiceAnswer.vue'
import EventDialog from '@/components/event/EventDialog.vue'
import TaskDialog from '@/components/task/TaskDialog.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { formatDeadline, formatDuration, formatFullDate, formatTime } from '@/composables/useFormat'
import { openItem } from '@/composables/useProcurementDialogs'
import {
  ENTITY_LABELS,
  FIELD_LABELS,
  currentStep,
  dayToDeadlineIso,
  emptyPass,
  fieldList,
  finishedText,
  freeLocationBody,
  ignoreBody,
  ignoreLabel,
  marksOf,
  openQuestions,
  orderQueue,
  parseDurationInput,
  placesBody,
  progressOf,
  questionOf,
  readSkips,
  rememberSkip,
  seriesDeadlineBody,
  skipKey,
  unignoreBody,
  withMarks,
  type PassMarks,
  type PassState,
  type StorageLike,
} from '@/lib/completeness'
import { rememberPlaces } from '@/lib/places'

/**
 * Der Durchgang «Vervollständigen» (`docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * 2.3 und 7.8): ein Eintrag nach dem anderen, je Eintrag eine Frage nach der
 * anderen, mit schnellen Antworten.
 *
 * - **Überspringen**: diese Frage jetzt nicht (sie kommt im nächsten
 *   Durchgang wieder, nach den noch nie übersprungenen). **Eintrag
 *   überspringen ›**: alle restlichen Fragen dieses Eintrags.
 * - **Ignorieren** (je Frage eigenes Wort, darunter «nicht mehr fragen»):
 *   PATCH mit `notNeeded`; 10 Sekunden «Rückgängig» (die Frist ruht, solange
 *   Zeiger oder Fokus auf der Leiste sind).
 * - Geantwortet wird über die bestehenden PATCH-Endpunkte (Terminserien mit
 *   «alle», Serienaufgaben schreiben den Prototyp mit, E13).
 * - Ein Tipp auf den Titel öffnet das volle Formular; danach geht es weiter.
 * - Nach jeder Antwort steht der Fokus auf der neuen Frage (mit Eintrag für
 *   Vorleser).
 *
 * Eine Komponente für das Fenster am Computer und die Seite auf dem Handy
 * (`surface`). In jeder Frage steht «Antwort sagen» (Paket V2,
 * `CompletenessVoiceAnswer`): eine Änderung per Diktat für genau diesen
 * Eintrag; danach «Rückgängig» in derselben Leiste wie nach dem Ignorieren.
 * Der Slot `antwort` (mit `entry`, `field`, `busy` und `done(fields)`)
 * ersetzt das Feld bei Bedarf.
 */
const props = defineProps<{ surface: 'dialog' | 'page' }>()
const emit = defineEmits<{ close: [] }>()
defineSlots<{
  antwort?(props: {
    entry: CompletenessEntryDto
    field: CompletenessField
    busy: boolean
    done: (fields: readonly CompletenessField[]) => void
  }): unknown
}>()

const headingId = useId()

function storage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

const queue = useCompletenessQueue()
/** Die Überspringen-Marken zu Beginn des Durchgangs: sie ordnen, ohne dass die Liste springt. */
const skipsAtStart = readSkips(storage())
const pass = shallowRef<PassState>(emptyPass())
/** Die Marken, die dieser Durchgang geschrieben hat (vor dem Neuladen der Liste). */
const localMarks = shallowRef<PassMarks>(new Map())
/** Einträge, bei denen in diesem Durchgang etwas übersprungen wurde. */
const skippedEntries = shallowRef<ReadonlySet<string>>(new Set())

const ordered = computed(() => orderQueue(queue.data.value?.items ?? [], skipsAtStart))
const step = computed(() => currentStep(ordered.value, skipsAtStart, pass.value))
const progress = computed(() => progressOf(ordered.value, skipsAtStart, pass.value))
const entry = computed(() => step.value?.entry ?? null)
const field = computed(() => step.value?.field ?? null)
const loaded = computed(() => queue.data.value !== undefined)
const finished = computed(() => loaded.value && step.value === null)
const ending = computed(() => finishedText(progress.value.total, skippedEntries.value.size))

const updateTask = useUpdateTask()
const updateEvent = useUpdateEvent()
const updateItem = useUpdateProcurementItem()
const busy = ref(false)
/** «Antwort sagen» rechnet oder übernimmt gerade: der Durchgang wartet mit. */
const voiceBusy = ref(false)
const locked = computed(() => busy.value || voiceBusy.value)
// Ein neuer Eintrag oder eine neue Frage hat eine frische Antwortkarte.
watch([() => entry.value?.id, () => field.value], () => (voiceBusy.value = false))
const error = ref('')

/** Was der Eintrag schon hat — damit die Frage nicht im luftleeren Raum steht. */
const facts = computed<string[]>(() => {
  const current = entry.value
  if (!current) return []
  const out: string[] = []
  if (current.entityType === 'EVENT' && current.startsAt) {
    out.push(`${formatFullDate(current.startsAt)}, ${formatTime(current.startsAt)}`)
  }
  if (current.latestEndAt) out.push(`bis ${formatDeadline(current.latestEndAt)}`)
  if (current.estimatedDurationMinutes) out.push(formatDuration(current.estimatedDurationMinutes))
  if (current.places.length > 0) out.push(current.places.map((place) => place.name).join(', '))
  return out
})

// ── Fortschritt im Durchgang ────────────────────────────────────────────────

function markField(target: CompletenessEntryDto, done: CompletenessField): void {
  const fields = new Set(pass.value.fields)
  fields.add(skipKey(target.key, done))
  const entries = new Set(pass.value.entries)
  const next: PassState = { entries, fields }
  if (openQuestions(target, skipsAtStart, next).length === 0) entries.add(target.key)
  pass.value = next
  resetInputs()
}

function noteSkipped(key: string): void {
  skippedEntries.value = new Set([...skippedEntries.value, key])
}

function skipQuestion(): void {
  const current = entry.value
  const asked = field.value
  if (!current || !asked) return
  rememberSkip(storage(), skipKey(current.key, asked))
  noteSkipped(current.key)
  markField(current, asked)
}

function skipEntry(): void {
  const current = entry.value
  if (!current) return
  rememberSkip(storage(), skipKey(current.key, '*'))
  noteSkipped(current.key)
  pass.value = {
    entries: new Set([...pass.value.entries, current.key]),
    fields: pass.value.fields,
  }
  resetInputs()
}

// ── Antworten ────────────────────────────────────────────────────────────────

async function send(target: CompletenessEntryDto, body: Record<string, unknown>): Promise<void> {
  if (target.entityType === 'TASK') {
    await updateTask.mutateAsync({ id: target.id, body })
  } else if (target.entityType === 'EVENT') {
    // Eine Antwort gilt für die ganze Serie (E13).
    await updateEvent.mutateAsync({ id: target.id, body, scope: target.seriesId ? 'all' : 'this' })
  } else {
    await updateItem.mutateAsync({ id: target.id, body: body as never })
  }
}

/** Schickt die Antwort; `before` läuft nach dem Erfolg, noch vor dem Weiterschalten. */
async function answer(body: Record<string, unknown>, before?: () => void): Promise<boolean> {
  const current = entry.value
  const asked = field.value
  if (!current || !asked || locked.value) return false
  busy.value = true
  error.value = ''
  try {
    await send(current, body)
    before?.()
    markField(current, asked)
    return true
  } catch (cause) {
    error.value =
      cause instanceof Error && cause.message ? cause.message : 'Das hat nicht geklappt.'
    return false
  } finally {
    busy.value = false
  }
}

function answerDuration(minutes: number): void {
  void answer({ estimatedDurationMinutes: minutes })
}

const otherDuration = ref('')
const otherDurationOpen = ref(false)
const otherDurationError = ref('')
const otherDurationForm = ref<HTMLFormElement | null>(null)
function submitOtherDuration(): void {
  const minutes = parseDurationInput(otherDuration.value)
  if (minutes === null) {
    otherDurationError.value = 'Zum Beispiel «45», «1.5 h» oder «1:30».'
    return
  }
  answerDuration(minutes)
}
function openOtherDuration(): void {
  otherDurationOpen.value = true
  void nextTick(() => otherDurationForm.value?.querySelector('input')?.focus())
}

const today = (): string => localDateOf(new Date())
function answerDeadline(quick: DeadlineQuickAnswer): void {
  void answer({ latestEndAt: dayToDeadlineIso(quickDeadlineDate(quick, today())) })
}
const pickedDay = ref('')
const dayOpen = ref(false)
const dayForm = ref<HTMLFormElement | null>(null)
function submitDay(): void {
  if (pickedDay.value) void answer({ latestEndAt: dayToDeadlineIso(pickedDay.value) })
}
function openDay(): void {
  dayOpen.value = true
  void nextTick(() => {
    const input = dayForm.value?.querySelector('input')
    if (!input) return
    input.focus()
    try {
      // Der Wähler gleich offen, wo der Browser es erlaubt (sonst ein Tipp mehr).
      input.showPicker?.()
    } catch {
      // Ohne Nutzergeste oder nicht unterstützt: das Feld hat den Fokus.
    }
  })
}
function answerSeriesDeadline(days: number): void {
  const current = entry.value
  if (current) void answer(seriesDeadlineBody(current, days))
}
const isSeriesDeadline = computed(
  () => entry.value?.entityType === 'TASK' && Boolean(entry.value.afterCompletion),
)

function answerPlaces(ids: string[]): void {
  const current = entry.value
  if (!current) return
  void answer(placesBody(current.entityType, ids)).then((ok) => {
    if (ok) rememberPlaces(ids)
  })
}
function answerFreeLocation(text: string): void {
  void answer(freeLocationBody(text))
}

/** Für V2 («Antwort sagen»): die übernommenen Angaben als erledigt markieren. */
function slotDone(fields: readonly CompletenessField[]): void {
  const current = entry.value
  if (!current) return
  for (const done of fields) markField(current, done)
}

const undoDictation = useUndoDictation()

/**
 * «Antwort sagen» ist übernommen: Angaben markieren, «Rückgängig» anbieten
 * (wie jede Änderung per Diktat, über `POST /capture/dictation/undo`).
 */
function voiceAnswered(fields: CompletenessField[], entryId: string): void {
  // Die Antwortkarte hängt gleich aus und kann «fertig» nicht mehr melden.
  voiceBusy.value = false
  const current = entry.value
  if (!current) return
  offerUndo({
    target: current,
    fields,
    label: fields.length
      ? `${ENTITY_LABELS[current.entityType]} «${current.title}»: ${fieldList(fields)} übernommen`
      : `${ENTITY_LABELS[current.entityType]} «${current.title}»: geändert`,
    revert: async () => {
      const response = await undoDictation.mutateAsync({ entryIds: [entryId] })
      const status = response.results[0]?.status
      if (status !== 'UNDONE' && status !== 'ALREADY') throw new Error('Rückgängig')
    },
  })
  slotDone(fields)
}

// ── «Rückgängig» nach Ignorieren und nach «Antwort sagen» ───────────────────

interface Undo {
  target: CompletenessEntryDto
  /** Diese Fragen kommen nach dem Zurücknehmen im selben Durchgang wieder. */
  fields: CompletenessField[]
  label: string
  revert: () => Promise<void>
}
const UNDO_MS = 10_000
const undo = ref<Undo | null>(null)
let undoTimer: ReturnType<typeof setTimeout> | null = null
let undoPaused = false

function startUndoTimer(): void {
  if (undoTimer) clearTimeout(undoTimer)
  undoTimer = setTimeout(() => (undo.value = null), UNDO_MS)
}
/** Zeiger oder Fokus auf der Leiste: die Frist ruht, damit «Rückgängig» erreichbar bleibt. */
function pauseUndo(): void {
  undoPaused = true
  if (undoTimer) clearTimeout(undoTimer)
  undoTimer = null
}
function resumeUndo(): void {
  if (!undoPaused) return
  undoPaused = false
  if (undo.value) startUndoTimer()
}

function offerUndo(next: Undo): void {
  undo.value = next
  if (!undoPaused) startUndoTimer()
}

async function ignore(): Promise<void> {
  const current = entry.value
  const asked = field.value
  if (!current || !asked) return
  // Vom eigenen, neueren Stand aus: die Liste ist evtl. noch nicht nachgeladen.
  const body = ignoreBody(marksOf(current, localMarks.value), asked)
  const ok = await answer(body, () => {
    localMarks.value = withMarks(localMarks.value, current.key, body.notNeeded)
  })
  if (!ok) return
  offerUndo({
    target: current,
    fields: [asked],
    label: `${ENTITY_LABELS[current.entityType]} «${current.title}»: ${FIELD_LABELS[asked]} nicht nötig`,
    revert: async () => {
      // Nur diese eine Marke fällt weg; andere, seither gesetzte bleiben.
      const back = unignoreBody(marksOf(current, localMarks.value), asked)
      await send(current, back)
      localMarks.value = withMarks(localMarks.value, current.key, back.notNeeded)
    },
  })
}

async function revertUndo(): Promise<void> {
  const last = undo.value
  if (!last || locked.value) return
  busy.value = true
  try {
    await last.revert()
    undo.value = null
    if (undoTimer) clearTimeout(undoTimer)
    undoTimer = null
    undoPaused = false
    const fields = new Set(pass.value.fields)
    for (const asked of last.fields) fields.delete(skipKey(last.target.key, asked))
    const entries = new Set(pass.value.entries)
    entries.delete(last.target.key)
    pass.value = { entries, fields }
  } catch {
    error.value = 'Rückgängig hat nicht geklappt.'
  } finally {
    busy.value = false
  }
}

onBeforeUnmount(() => {
  if (undoTimer) clearTimeout(undoTimer)
})

function resetInputs(): void {
  otherDuration.value = ''
  otherDurationOpen.value = false
  otherDurationError.value = ''
  pickedDay.value = ''
  dayOpen.value = false
  error.value = ''
}

// ── Das volle Formular ───────────────────────────────────────────────────────

const editTaskId = ref<string | null>(null)
const editEventId = ref<string | null>(null)
const editTask = useTask(editTaskId)
const editEvent = useEvent(editEventId)

function openForm(): void {
  const current = entry.value
  if (!current) return
  // Das Formular kann die Marken ändern: ab jetzt gilt wieder der Stand des Servers.
  const marks = new Map(localMarks.value)
  marks.delete(current.key)
  localMarks.value = marks
  if (current.entityType === 'TASK') editTaskId.value = current.id
  else if (current.entityType === 'EVENT') editEventId.value = current.id
  else openItem(current.id)
}

// Ist alles erledigt: kurz das Ende zeigen, dann schliessen — aber erst, wenn
// kein Formular mehr offen ist und «Rückgängig» abgelaufen ist.
let closeTimer: ReturnType<typeof setTimeout> | null = null
watch([finished, undo, editTaskId, editEventId], ([done, pending, task, event]) => {
  if (closeTimer) clearTimeout(closeTimer)
  closeTimer = null
  if (done && !pending && !task && !event) {
    closeTimer = setTimeout(() => emit('close'), 2_500)
  }
})
onBeforeUnmount(() => {
  if (closeTimer) clearTimeout(closeTimer)
})

// ── Fokus: nach jeder Antwort auf die neue Frage (bzw. das Ende) ────────────

const root = ref<HTMLElement | null>(null)
const questionEl = ref<HTMLElement | null>(null)
const doneEl = ref<HTMLElement | null>(null)
const stepKey = computed(() => {
  if (entry.value && field.value) return `${entry.value.key}:${field.value}`
  return finished.value ? 'fertig' : null
})
watch(stepKey, (now, before) => {
  // Beim ersten Laden setzt die Hülle den Fokus auf die Überschrift.
  if (!now || !before) return
  void nextTick(() => {
    // Liegt der Fokus in einem anderen Fenster (volles Formular), bleibt er dort.
    const active = document.activeElement
    const ours = !active || active === document.body || Boolean(root.value?.contains(active))
    if (!ours) return
    const target = now === 'fertig' ? doneEl.value : questionEl.value
    target?.focus({ preventScroll: true })
  })
})

defineExpose({ busy: (): boolean => locked.value })
</script>

<template>
  <div ref="root" class="flex min-h-0 flex-1 flex-col" data-testid="completeness-flow">
    <div
      class="flex items-center gap-2 border-b py-1"
      :class="props.surface === 'page' ? 'sticky top-0 z-10 bg-background px-1' : 'pl-4 pr-2'"
    >
      <button
        v-if="props.surface === 'page'"
        type="button"
        class="flex h-11 shrink-0 items-center gap-1 rounded-md pl-1 pr-3 text-sm text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        @click="emit('close')"
      >
        <ChevronLeft class="size-5" aria-hidden="true" />
        Zurück
      </button>
      <component
        :is="props.surface === 'page' ? 'h1' : 'h2'"
        :id="headingId"
        tabindex="-1"
        class="min-w-0 truncate text-lg font-semibold tracking-tight focus:outline-none"
        data-completeness-heading
      >
        Vervollständigen
      </component>
      <!-- Der Fortschritt eigens, damit ihn ein langer Kopf nicht abschneidet. -->
      <span
        v-if="step"
        class="shrink-0 text-sm tabular-nums text-muted-foreground"
        data-testid="completeness-progress"
      >
        {{ progress.position }} von {{ progress.total }}
      </span>
      <span class="flex-1" />
      <!-- Auf der Seite tut «‹ Zurück» dasselbe. -->
      <Button v-if="props.surface === 'dialog'" variant="ghost" size="sm" @click="emit('close')">
        Fertig
      </Button>
      <button
        v-if="props.surface === 'dialog'"
        type="button"
        class="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label="Schliessen"
        @click="emit('close')"
      >
        <X class="size-5" aria-hidden="true" />
      </button>
    </div>

    <!-- «Rückgängig» nach dem Ignorieren: die Live-Region steht immer da (sonst
         sagen Vorleser sie nicht an), oben, damit sie mit wenigen Tabs (rückwärts
         von der Frage) erreichbar ist. Zeiger oder Fokus halten die Frist an. -->
    <div
      role="status"
      aria-live="polite"
      @mouseenter="pauseUndo"
      @mouseleave="resumeUndo"
      @focusin="pauseUndo"
      @focusout="resumeUndo"
    >
      <div
        v-if="undo"
        class="flex items-center justify-between gap-3 border-b bg-accent/40 px-4 py-1 text-sm"
        data-testid="completeness-undo"
      >
        <span class="min-w-0 truncate">{{ undo.label }}</span>
        <Button variant="ghost" size="sm" :disabled="locked" @click="revertUndo">
          Rückgängig
        </Button>
      </div>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto p-4">
      <p v-if="queue.isError.value" class="text-sm text-destructive">
        Die Liste liess sich nicht laden.
      </p>
      <p v-else-if="!loaded" class="text-sm text-muted-foreground">Lädt …</p>

      <div v-else-if="finished" class="py-10 text-center" data-testid="completeness-done">
        <p ref="doneEl" tabindex="-1" class="text-base font-medium focus:outline-none">
          {{ ending.title }}
        </p>
        <p class="mt-1 text-sm text-muted-foreground">{{ ending.detail }}</p>
        <Button class="mt-4" variant="outline" @click="emit('close')">Schliessen</Button>
      </div>

      <section
        v-else-if="entry && field"
        :key="`${entry.key}:${field}`"
        class="space-y-4"
        :aria-labelledby="headingId"
        data-testid="completeness-card"
      >
        <div class="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
          <div class="min-w-0">
            <p class="text-xs uppercase tracking-wide text-muted-foreground">
              {{ ENTITY_LABELS[entry.entityType] }}
            </p>
            <button
              type="button"
              class="line-clamp-2 max-w-full break-words text-left text-base font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title="Ganzes Formular öffnen"
              @click="openForm"
            >
              {{ entry.title }}
            </button>
            <p v-if="facts.length > 0" class="text-sm text-muted-foreground">
              {{ facts.join(' · ') }}
            </p>
            <p
              v-if="entry.seriesId"
              class="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"
            >
              <Repeat class="size-3" aria-hidden="true" />
              Gilt für die ganze Serie
            </p>
          </div>
          <button
            type="button"
            class="-ml-2 flex min-h-11 shrink-0 items-center gap-0.5 self-start rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:ml-0"
            data-testid="completeness-skip-entry"
            @click="skipEntry"
          >
            Eintrag überspringen
            <ChevronRight class="size-4" aria-hidden="true" />
          </button>
        </div>

        <p
          ref="questionEl"
          tabindex="-1"
          class="text-lg font-medium focus:outline-none"
          data-testid="completeness-question"
        >
          <span class="sr-only">{{ ENTITY_LABELS[entry.entityType] }} «{{ entry.title }}»: </span>
          {{ questionOf(entry, field) }}
        </p>

        <!-- Dauer -->
        <div v-if="field === 'DURATION'" class="space-y-2">
          <div class="flex flex-wrap gap-2">
            <Button
              v-for="minutes in DURATION_QUICK_MINUTES"
              :key="minutes"
              variant="outline"
              :disabled="locked"
              @click="answerDuration(minutes)"
            >
              {{ formatDuration(minutes) }}
            </Button>
            <Button variant="ghost" :disabled="locked" @click="openOtherDuration">Andere …</Button>
          </div>
          <form
            v-if="otherDurationOpen"
            ref="otherDurationForm"
            class="flex gap-2"
            @submit.prevent="submitOtherDuration"
          >
            <Input
              v-model="otherDuration"
              class="max-w-40"
              placeholder="z.B. 45 oder 1.5 h"
              aria-label="Dauer"
              :invalid="Boolean(otherDurationError)"
            />
            <Button type="submit" variant="outline" :disabled="locked">Übernehmen</Button>
          </form>
          <p v-if="otherDurationError" class="text-sm text-destructive">{{ otherDurationError }}</p>
        </div>

        <!-- Frist einer Serienaufgabe: x Tage nach Beginn des Vorkommens -->
        <div v-else-if="field === 'DEADLINE' && isSeriesDeadline" class="flex flex-wrap gap-2">
          <Button
            v-for="days in SERIES_DEADLINE_OFFSETS"
            :key="days"
            variant="outline"
            :disabled="locked"
            @click="answerSeriesDeadline(days)"
          >
            {{ seriesDeadlineLabel(days) }}
          </Button>
        </div>

        <!-- Frist (spätestens abschliessen) -->
        <div v-else-if="field === 'DEADLINE'" class="space-y-2">
          <div class="flex flex-wrap gap-2">
            <Button
              v-for="quick in DEADLINE_QUICK_ANSWERS"
              :key="quick"
              variant="outline"
              :disabled="locked"
              @click="answerDeadline(quick)"
            >
              {{ DEADLINE_QUICK_LABELS[quick] }}
            </Button>
            <Button variant="ghost" :disabled="locked" @click="openDay">Datum wählen …</Button>
          </div>
          <form v-if="dayOpen" ref="dayForm" class="flex gap-2" @submit.prevent="submitDay">
            <Input v-model="pickedDay" type="date" class="max-w-48" aria-label="Frist" />
            <Button type="submit" variant="outline" :disabled="locked || !pickedDay">
              Übernehmen
            </Button>
          </form>
        </div>

        <!-- Ort -->
        <CompletenessPlaceAnswer
          v-else-if="field === 'PLACE'"
          :type="entry.entityType"
          :busy="locked"
          @places="answerPlaces"
          @free="answerFreeLocation"
        />

        <!-- «Antwort sagen» (V2) für genau diesen Eintrag. -->
        <slot name="antwort" :entry="entry" :field="field" :busy="busy" :done="slotDone">
          <CompletenessVoiceAnswer
            :entry="entry"
            :field="field"
            :busy="busy"
            @busy="voiceBusy = $event"
            @answered="voiceAnswered"
          />
        </slot>

        <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>

        <div class="flex items-end justify-between gap-6 border-t pt-3">
          <Button
            variant="ghost"
            :disabled="locked"
            data-testid="completeness-skip"
            @click="skipQuestion"
          >
            Überspringen
          </Button>
          <button
            type="button"
            class="flex min-h-11 flex-col items-end justify-center rounded-md px-3 py-1 text-right hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            :disabled="locked"
            data-testid="completeness-ignore"
            @click="ignore"
          >
            <span class="text-sm font-medium">{{ ignoreLabel(entry.entityType, field) }}</span>
            <span class="text-xs text-muted-foreground">nicht mehr fragen</span>
          </button>
        </div>
      </section>
    </div>

    <TaskDialog
      :open="Boolean(editTaskId && editTask.data.value)"
      :task="editTask.data.value ?? null"
      @close="editTaskId = null"
    />
    <EventDialog
      :open="Boolean(editEventId && editEvent.data.value)"
      :event="editEvent.data.value ?? null"
      @close="editEventId = null"
    />
  </div>
</template>
