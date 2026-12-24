<script setup lang="ts">
import { backwardEdges, type TaskBlockerDto, type TaskDto } from '@planner/shared'
import { ChevronDown, ChevronUp } from 'lucide-vue-next'
import { computed, nextTick, ref } from 'vue'
import { ApiError } from '@/api/client'
import {
  fetchSubtasks,
  useAddDependency,
  useCompleteTask,
  useCreateTask,
  useDeleteTask,
  useRemoveDependency,
  useReopenTask,
  useSubtasks,
  useUpdateTask,
} from '@/api/queries'
import WaitPicker from '@/components/task/WaitPicker.vue'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { completionFactsOf, useCompletionNotices } from '@/composables/useCompletionNotices'
import { useNow } from '@/composables/useNow'
import { useTimedQuestion } from '@/composables/useTimedQuestion'
import {
  currentBlockers,
  followsPrevious,
  overrideQuestion,
  removedStepNotes,
  startedWaitNotes,
  stepNoteText,
  stepsHeading,
  waitingText,
  type OverrideQuestion,
  type StepNote,
} from '@/lib/steps'
import { moveRequest, type MoveCommand } from '@/lib/task-order'

/**
 * Schritte — **genau eine Ebene**, kein beliebiges Verschachteln
 * (`docs/entwurf-mehrteilige-aufgaben.md`, 7.1).
 *
 * Bewusst schlank gehalten: Titel, Abhaken, Reihenfolge, Löschen. Dauer,
 * Datum, Orte und Notiz stehen im normalen Aufgabendialog; ein Tipp auf den
 * Titel öffnet ihn (`open`).
 *
 * «nach vorherigem» setzt bzw. entfernt die Abhängigkeit zum Schritt direkt
 * darüber. Umsortieren ändert keine Abhängigkeit; zeigt danach eine
 * rückwärts, sagt es ein Hinweis. Ist es gesetzt, steht daneben die
 * Wartezeit nach dem Schritt darüber. Andere Abhängigkeiten samt ihren
 * Wartezeiten bearbeitet der Dialog des Schritts.
 *
 * Eigene Reihenfolge innerhalb der Aufgabe (Entwurf Orte, 2.2): «Eins hoch»
 * und «Eins runter» je Zeile, auf der Zeile auch Alt + ↑/↓.
 */
const props = defineProps<{ task: TaskDto }>()
const emit = defineEmits<{ open: [TaskDto] }>()

const subtasks = useSubtasks(() => props.task.id)
const createTask = useCreateTask()
const completeTask = useCompleteTask()
const reopenTask = useReopenTask()
const deleteTask = useDeleteTask()
const updateTask = useUpdateTask()
const addDependency = useAddDependency()
const removeDependency = useRemoveDependency()
const { announceCompletion } = useCompletionNotices()
const now = useNow()
const list = ref<HTMLElement | null>(null)

const title = ref('')
const error = ref('')
/** Rückfrage beim Abhaken eines Schritts, der noch auf Offenes oder auf die Zeit wartet. */
const question = useTimedQuestion<OverrideQuestion & { stepId: string }>()

/** Hinweise nach dem Löschen und Abhaken: wer nun worauf oder bis wann wartet. */
const notes = ref<StepNote[]>([])
const noteText = computed(() =>
  notes.value
    .map((note) => stepNoteText(note, steps.value, now.value))
    .filter(Boolean)
    .join(' '),
)
/** Schritte, deren Abhaken gerade läuft; die übrigen bleiben bedienbar. */
const busy = ref(new Set<string>())

const steps = computed<TaskDto[]>(() => subtasks.data.value ?? [])
const backward = computed(() => backwardEdges(steps.value))
/** Während eine Abhängigkeit gesetzt oder gelöst wird, sind die Kästchen gesperrt. */
const linking = ref(false)

const isDone = (step: TaskDto): boolean =>
  step.statusCategory === 'DONE' || step.statusCategory === 'CANCELLED'

/** Eine neue Handlung räumt die Meldung der letzten weg. */
function clearMessages(): void {
  error.value = ''
  question.value = null
  notes.value = []
}

/** Verschwindet der Knopf unter dem Fokus, geht dieser an die Zeile zurück. */
async function focusRow(stepId: string): Promise<void> {
  await nextTick()
  if (document.activeElement && document.activeElement !== document.body) return
  list.value?.querySelector<HTMLElement>(`[data-subtask-id="${stepId}"] button`)?.focus()
}

function messageOf(caught: unknown, fallback = 'Das hat nicht geklappt.'): string {
  return caught instanceof ApiError ? caught.message : fallback
}

async function add(): Promise<void> {
  const value = title.value.trim()
  if (!value) return
  clearMessages()
  try {
    await createTask.mutateAsync({
      title: value,
      parentTaskId: props.task.id,
      // Die Tags der Elternaufgabe mitgeben: ein Schritt gehört zum selben
      // Vorhaben und soll im Kalender in derselben Farbe erscheinen.
      tagIds: props.task.tagIds,
    })
    title.value = ''
  } catch (caught) {
    error.value = messageOf(caught)
  }
}

async function toggle(step: TaskDto, override = false): Promise<void> {
  if (busy.value.has(step.id)) return
  clearMessages()
  if (override) void focusRow(step.id)
  busy.value.add(step.id)
  try {
    if (isDone(step)) {
      await reopenTask.mutateAsync(step.id)
      return
    }
    const before = completionFactsOf(step)
    const after = await completeTask.mutateAsync({
      id: step.id,
      ...(override ? { overrideDependencyLock: true } : {}),
    })
    announceCompletion(before, after)
    const fresh = await freshSteps()
    if (fresh) notes.value = startedWaitNotes(fresh, step.id, new Date())
  } catch (caught) {
    const override = overrideQuestion(caught, new Date(), 'Trotzdem abschliessen')
    if (override) question.value = { stepId: step.id, ...override }
    else error.value = messageOf(caught)
  } finally {
    busy.value.delete(step.id)
  }
}

function dismissQuestion(step: TaskDto): void {
  question.value = null
  void focusRow(step.id)
}

/** Setzt oder löst eine Abhängigkeit und wartet auf den neuen Stand der Liste. */
async function changeLink(input: { id: string; blockedByTaskId: string }, on: boolean) {
  if (linking.value) return
  clearMessages()
  linking.value = true
  try {
    await (on ? addDependency : removeDependency).mutateAsync(input)
    await subtasks.refetch()
  } catch (caught) {
    // Der Server erkennt Kreise und erklärt sie.
    error.value = messageOf(caught)
  } finally {
    linking.value = false
  }
}

async function unlink(step: TaskDto, blocker: TaskDto): Promise<void> {
  await changeLink({ id: step.id, blockedByTaskId: blocker.id }, false)
  await focusRow(step.id)
}

/**
 * Der Stand nach einer Änderung, für den Hinweis dazu. Nicht über `refetch()`:
 * Kommt die Live-Meldung dazwischen, bricht sie den Abruf ab, und er liefert den
 * alten Stand. Scheitert er, fehlt nur der Hinweis.
 */
async function freshSteps(): Promise<TaskDto[] | null> {
  return fetchSubtasks(props.task.id).catch(() => null)
}

/** Die Abhängigkeit vom Schritt direkt darüber; `undefined` ohne «nach vorherigem». */
function previousBlocker(index: number): TaskBlockerDto | undefined {
  const previous = steps.value[index - 1]
  return steps.value[index]?.blockedBy.find((blocker) => blocker.id === previous?.id)
}

/** Wie `waitingText`, aber ohne zu wiederholen, was «nach vorherigem» schon sagt. */
function waitingLine(step: TaskDto, index: number): string | null {
  const blockers = currentBlockers(step)
  const onlyPrevious = blockers.length === 1 && blockers[0]?.id === previousBlocker(index)?.id
  return onlyPrevious ? null : waitingText(step, now.value)
}

async function toggleFollows(event: Event, step: TaskDto): Promise<void> {
  const box = event.target as HTMLInputElement
  const previous = steps.value[steps.value.findIndex((entry) => entry.id === step.id) - 1]
  if (previous) await changeLink({ id: step.id, blockedByTaskId: previous.id }, box.checked)
  await nextTick()
  // Das Kästchen folgt dem Serverstand, auch wenn die Änderung scheiterte.
  box.checked = followsPrevious(
    steps.value,
    steps.value.findIndex((entry) => entry.id === step.id),
  )
  // Gesperrt verlor es den Fokus.
  if (document.activeElement === document.body) box.focus()
}

async function move(step: TaskDto, command: MoveCommand): Promise<void> {
  const ids = steps.value.map((entry) => entry.id)
  const request = moveRequest(ids, step.id, command)
  if (!request || updateTask.isPending.value) return
  clearMessages()
  try {
    await updateTask.mutateAsync({ id: step.id, body: request })
    await subtasks.refetch()
    await nextTick()
    // Der Fokus folgt der Zeile (mehrmals Alt + ↑/↓ hintereinander). Am Rand
    // ist derselbe Pfeil gesperrt: dann der andere, sonst der Abhak-Knopf.
    const row = list.value?.querySelector<HTMLElement>(`[data-subtask-id="${step.id}"]`)
    const other = command === 'up' ? 'down' : 'up'
    const target = [`[data-subtask-move="${command}"]`, `[data-subtask-move="${other}"]`, 'button']
      .map((selector) => row?.querySelector<HTMLButtonElement>(`${selector}:not(:disabled)`))
      .find((button) => button)
    target?.focus()
  } catch (caught) {
    error.value = messageOf(caught, 'Das Verschieben hat nicht geklappt.')
  }
}

function onKeydown(event: KeyboardEvent, step: TaskDto): void {
  if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
  // Bei der Wartezeit öffnet Alt + ↓ die Auswahl, im Zahlenfeld gehört die Taste
  // dem Feld. Vom Kästchen «nach vorherigem» aus wird verschoben.
  const target = event.target as HTMLElement | null
  if (target?.matches('select, textarea, input:not([type="checkbox"])')) return
  event.preventDefault()
  void move(step, event.key === 'ArrowUp' ? 'up' : 'down')
}

async function remove(step: TaskDto): Promise<void> {
  clearMessages()
  const before = steps.value
  try {
    await deleteTask.mutateAsync(step.id)
    // Aus dem neuen Stand: Der Server entscheidet, wer auf wen nachrückt.
    const fresh = await freshSteps()
    if (fresh) notes.value = removedStepNotes(before, fresh, step, new Date())
  } catch (caught) {
    error.value = messageOf(caught, 'Das Löschen hat nicht geklappt.')
  }
}
</script>

<template>
  <div class="space-y-2">
    <template v-if="steps.length">
      <p class="text-xs text-muted-foreground" data-testid="steps-heading">
        {{ stepsHeading(steps) }}
      </p>
      <ul ref="list" class="space-y-1">
        <li
          v-for="(step, index) in steps"
          :key="step.id"
          :data-subtask-id="step.id"
          class="text-sm"
          @keydown="onKeydown($event, step)"
        >
          <div class="flex items-center gap-2 pointer-coarse:min-h-11">
            <button
              type="button"
              class="touch-hit flex size-4 shrink-0 items-center justify-center rounded-full border-2 text-[10px] leading-none"
              :class="
                isDone(step)
                  ? 'border-success bg-success text-white'
                  : 'border-muted-foreground/40 hover:border-foreground'
              "
              :aria-label="isDone(step) ? 'Wieder öffnen' : 'Abschliessen'"
              :aria-disabled="busy.has(step.id) || undefined"
              @click="toggle(step)"
            >
              <span v-if="isDone(step)" aria-hidden="true">✓</span>
            </button>
            <button
              type="button"
              class="min-w-0 flex-1 truncate text-left underline-offset-2 hover:underline pointer-coarse:min-h-11"
              :class="[
                isDone(step) ? 'text-muted-foreground line-through' : '',
                waitingText(step, now) ? 'text-muted-foreground' : '',
              ]"
              :aria-label="`${step.title} öffnen`"
              data-testid="step-open"
              @click="emit('open', step)"
            >
              {{ step.title }}
            </button>
            <button
              v-if="steps.length > 1"
              type="button"
              class="flex shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30 pointer-coarse:size-11"
              :disabled="index === 0"
              :aria-label="`${step.title}: eins hoch`"
              aria-keyshortcuts="Alt+ArrowUp"
              data-subtask-move="up"
              @click="move(step, 'up')"
            >
              <ChevronUp class="size-4" aria-hidden="true" />
            </button>
            <button
              v-if="steps.length > 1"
              type="button"
              class="flex shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30 pointer-coarse:size-11"
              :disabled="index === steps.length - 1"
              :aria-label="`${step.title}: eins runter`"
              aria-keyshortcuts="Alt+ArrowDown"
              data-subtask-move="down"
              @click="move(step, 'down')"
            >
              <ChevronDown class="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="flex shrink-0 items-center justify-center text-xs text-muted-foreground hover:text-destructive pointer-coarse:w-11"
              :aria-label="`${step.title} löschen`"
              @click="remove(step)"
            >
              ×
            </button>
          </div>

          <!-- Zweite Zeile: Abhängigkeit vom Schritt darüber samt Wartezeit, und worauf dieser wartet. -->
          <div
            v-if="index > 0 || waitingLine(step, index)"
            class="flex min-w-0 flex-wrap items-center gap-x-3 pl-6 text-xs text-muted-foreground"
          >
            <label
              v-if="index > 0"
              class="flex shrink-0 cursor-pointer items-center gap-2 py-0.5 pointer-coarse:min-h-11"
            >
              <input
                type="checkbox"
                class="size-4 shrink-0"
                :checked="followsPrevious(steps, index)"
                :disabled="linking"
                :aria-label="`${step.title}: nach vorherigem`"
                data-testid="step-follows"
                @change="toggleFollows($event, step)"
              />
              nach vorherigem
            </label>
            <WaitPicker
              v-if="previousBlocker(index)"
              :key="previousBlocker(index)!.id"
              :task-id="step.id"
              :blocker="previousBlocker(index)!"
              :disabled="linking"
              short
              @saved="clearMessages"
            />
            <span
              v-if="waitingLine(step, index)"
              class="min-w-0 break-words"
              data-testid="step-waiting"
            >
              {{ waitingLine(step, index) }}
            </span>
          </div>

          <!-- Dieselbe Rückfrage wie in der Liste. -->
          <Alert v-if="question?.stepId === step.id" variant="warning" class="my-2">
            <p>{{ question.message }}</p>
            <div class="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" @click="toggle(step, true)">
                {{ question.confirm }}
              </Button>
              <Button size="sm" variant="ghost" @click="dismissQuestion(step)">Abbrechen</Button>
            </div>
          </Alert>
        </li>
      </ul>
    </template>

    <!-- Immer im Dokument, auch leer: Nur so lesen Vorleseprogramme neue Hinweise vor. -->
    <div
      aria-live="polite"
      :class="backward.length > 0 || noteText ? 'space-y-2' : 'sr-only'"
      data-testid="steps-notes"
    >
      <p v-if="noteText" class="break-words text-sm text-muted-foreground">{{ noteText }}</p>
      <!-- Bleibt, bis die Reihenfolge stimmt oder die Abhängigkeit gelöst ist. -->
      <div
        v-for="edge in backward"
        :key="`${edge.step.id}-${edge.blocker.id}`"
        class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm text-warning-foreground"
        data-testid="step-backward"
      >
        <p class="min-w-0 flex-1 basis-48 break-words">
          «{{ edge.step.title }}» wartet auf «{{ edge.blocker.title }}», steht aber davor.
        </p>
        <Button
          size="sm"
          variant="outline"
          :disabled="linking"
          @click="unlink(edge.step, edge.blocker)"
        >
          Abhängigkeit lösen
        </Button>
      </div>
    </div>

    <form @submit.prevent="add">
      <Input v-model="title" placeholder="Schritt hinzufügen …" class="h-8 text-sm" />
    </form>

    <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
  </div>
</template>
