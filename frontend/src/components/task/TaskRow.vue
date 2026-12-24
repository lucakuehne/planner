<script setup lang="ts">
import type { TaskDto } from '@planner/shared'
import {
  CalendarClock,
  Ellipsis,
  Globe,
  GripVertical,
  MapPin,
  ShoppingBasket,
} from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { ApiError } from '@/api/client'
import { useCompleteTask, useReopenTask } from '@/api/queries'
import Alert from '@/components/ui/Alert.vue'
import TaskTags from '@/components/task/TaskTags.vue'
import { TAGS_ENABLED } from '@/lib/features'
import Button from '@/components/ui/Button.vue'
import { suggestedActualMinutes } from '@/composables/useCompletion'
import { completionFactsOf, useCompletionNotices } from '@/composables/useCompletionNotices'
import { formatDeadline, formatDuration } from '@/composables/useFormat'
import { placesInOrder, placesSummary } from '@/lib/places'
import { blockerTitles, currentBlockers, stepsSummary, waitingText } from '@/lib/steps'
import { MOVE_COMMAND_LABELS, type MoveCommand } from '@/lib/task-order'

/**
 * Eine Aufgabe in einer Liste.
 *
 * Der Abhak-Knopf ist die häufigste Handlung, deshalb liegt er links und ist
 * gross genug für den Daumen. Zwei Rückfragen können dabei auftreten: offene
 * Schritte und eine Statussperre aus Abhängigkeiten — beide werden hier
 * beantwortet, nicht in einem eigenen Dialog.
 */
const props = defineProps<{
  task: TaskDto
  /**
   * Eigene Reihenfolge (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 7.2):
   * Griff zum Ziehen (Computer), Halten der Zeile (Handy), Menü ⋯ und
   * Alt + ↑/↓. Fehlt es, ist die Zeile nicht verschiebbar (andere Sortierung,
   * nur Lesen, «Aktuell»).
   */
  reorder?: { commands: MoveCommand[] }
  /** Diese Zeile wird gerade gezogen. */
  dragging?: boolean
  /**
   * Der Ort, an dem man gerade ist («Aufgaben hier» im Ladenmodus): Er steht
   * in der Ortsangabe vorne.
   */
  currentPlaceId?: string | null
}>()
const emit = defineEmits<{
  edit: [TaskDto]
  /** Aufnehmen: Griff (Maus) oder Halten der Zeile (Finger). */
  grab: [PointerEvent]
  move: [MoveCommand]
}>()

/** Auf dem Handy nimmt Halten der ganzen Zeile sie auf; die Maus nimmt den Griff. */
function onRowPointerDown(event: PointerEvent): void {
  if (!props.reorder || event.pointerType === 'mouse') return
  emit('grab', event)
}

/** Alt + ↑/↓, solange der Fokus in der Zeile liegt. */
function onKeydown(event: KeyboardEvent): void {
  if (!props.reorder || !event.altKey) return
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
  // Im Menü ⋯ öffnet Alt + ↓ die Auswahl, im Feld der Ist-Dauer gehört die
  // Taste dem Feld — dort wird nicht verschoben.
  const target = event.target as HTMLElement | null
  if (target && ['SELECT', 'INPUT', 'TEXTAREA'].includes(target.tagName)) return
  event.preventDefault()
  emit('move', event.key === 'ArrowUp' ? 'up' : 'down')
}

/**
 * Ob die Auswahl des Menüs ⋯ gerade offen ist (geschätzt). Unter Windows
 * wechseln ↑/↓ und Buchstaben auf einem **geschlossenen** Auswahlfeld sofort
 * den Wert und lösen `change` aus — wer nur durchtabbt und ↓ drückt, schöbe
 * die Aufgabe ungewollt. Geschlossen werden diese Tasten deshalb geschluckt;
 * geöffnet (Leertaste, F4, Alt + ↓, Klick) wählen sie wie gewohnt.
 */
let menuOpen = false

const MENU_STEP_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])

function onMenuKeydown(event: KeyboardEvent): void {
  const opens =
    event.key === ' ' ||
    event.key === 'F4' ||
    (event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp'))
  if (opens) {
    menuOpen = !menuOpen
    return
  }
  if (event.key === 'Escape' || event.key === 'Enter' || event.key === 'Tab') {
    menuOpen = false
    return
  }
  if (menuOpen || event.ctrlKey || event.metaKey) return
  if (MENU_STEP_KEYS.has(event.key) || event.key.length === 1) event.preventDefault()
}

/** Ein Klick öffnet die Auswahl; Escape, Auswahl oder Wegklicken schliessen sie. */
function onMenuPointerDown(): void {
  menuOpen = true
}

function onMenuBlur(): void {
  menuOpen = false
}

function onMenu(event: Event): void {
  menuOpen = false
  const select = event.target as HTMLSelectElement
  if (select.value) emit('move', select.value as MoveCommand)
  // Ein Befehlsfeld, keine Anzeige: zurück auf den leeren Eintrag.
  select.value = ''
}

const complete = useCompleteTask()
const reopen = useReopenTask()
const { announceCompletion } = useCompletionNotices()

/** Rückfrage oder Meldung unter der Zeile, mit dem Text des Servers. */
const question = ref<null | { kind: 'subtasks' | 'blocked' | 'failed'; message: string }>(null)
const actualMinutes = ref('')
const askDuration = ref(false)

const isDone = computed(
  () => props.task.statusCategory === 'DONE' || props.task.statusCategory === 'CANCELLED',
)
const openBlockers = computed(() => currentBlockers(props.task))
const isBlocked = computed(() => openBlockers.value.length > 0)
/** Ein Schritt wartet auf andere («nach: Planen»); sonst heisst es «blockiert durch». */
const waiting = computed(() => (props.task.parentTaskId ? waitingText(props.task) : null))
const steps = computed(() => stepsSummary(props.task))

/** «Waschstrasse Hinwil +1» (Entwurf Orte, 7.2); Online nur mit Weltkugel. */
const placeLine = computed(() => placesSummary(props.task.places, props.currentPlaceId))
const firstPlace = computed(() => placesInOrder(props.task.places, props.currentPlaceId)[0])
const firstPlaceOnline = computed(() => firstPlace.value?.kind === 'ONLINE')
/** Ein Online-Ort mit Website (nicht im Papierkorb): ein Tipp auf die Weltkugel öffnet sie. */
const website = computed(
  () =>
    props.task.places.find((place) => place.kind === 'ONLINE' && place.websiteUrl && !place.deleted)
      ?.websiteUrl,
)

function showFailure(error: unknown, fallback: string): void {
  question.value = {
    kind: 'failed',
    message: error instanceof ApiError ? error.message : fallback,
  }
}

async function toggle(): Promise<void> {
  if (isDone.value) {
    question.value = null
    try {
      await reopen.mutateAsync(props.task.id)
    } catch (error) {
      showFailure(error, 'Die Aufgabe konnte nicht wieder geöffnet werden.')
    }
    return
  }
  // Gefragt wird nur, wenn es etwas zu vergleichen gibt — die Regel dazu
  // steht in `useCompletion`.
  const suggestion = suggestedActualMinutes(props.task)
  if (suggestion !== null && !askDuration.value) {
    askDuration.value = true
    actualMinutes.value = String(suggestion)
    return
  }
  await send({})
}

/** Abbrechen heisst: nichts abschliessen und nichts merken. */
function cancel(): void {
  askDuration.value = false
  actualMinutes.value = ''
  question.value = null
}

async function send(extra: Record<string, unknown>): Promise<void> {
  // Der Stand vor dem Abhaken: danach zählt der Server die eben erledigten
  // Pakete nicht mehr, und der Hinweis spräche von null Paketen.
  const before = completionFactsOf(props.task)
  try {
    const after = await complete.mutateAsync({
      id: props.task.id,
      ...(actualMinutes.value ? { actualDurationMinutes: Number(actualMinutes.value) } : {}),
      ...extra,
    })
    question.value = null
    askDuration.value = false
    actualMinutes.value = ''
    announceCompletion(before, after)
  } catch (error) {
    const code = error instanceof ApiError ? error.code : undefined
    if (error instanceof ApiError && code === 'OPEN_SUBTASKS') {
      question.value = { kind: 'subtasks', message: error.message }
    } else if (error instanceof ApiError && code === 'BLOCKED_BY_DEPENDENCY') {
      question.value = { kind: 'blocked', message: error.message }
    } else {
      showFailure(error, 'Die Aufgabe konnte nicht abgeschlossen werden.')
    }
  }
}
</script>

<template>
  <div
    class="group border-b last:border-b-0"
    :class="[
      dragging ? 'opacity-40' : '',
      // Nur für den Finger (Halten der Zeile): mit der Maus bleibt der Titel
      // markierbar, gezogen wird dort nur am Griff.
      reorder ? '[-webkit-touch-callout:none] pointer-coarse:select-none' : '',
    ]"
    :data-task-id="task.id"
    @pointerdown="onRowPointerDown"
    @keydown="onKeydown"
  >
    <div class="flex items-start gap-3 px-3 py-2.5" :class="reorder ? 'md:pl-1' : ''">
      <!-- Griff am Computer: erscheint beim Darüberfahren. Nur der Griff nimmt
           die Maus, damit ein Klick auf die Zeile ein Klick bleibt. Nur bei
           feinem Zeiger: auf dem Tablet läge er unsichtbar mit
           `touch-none` am Zeilenrand und schluckte dort das Wischen. -->
      <button
        v-if="reorder"
        type="button"
        class="-mr-2 mt-0.5 hidden shrink-0 cursor-grab touch-none rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 pointer-fine:md:block"
        :aria-label="`${task.title} verschieben (Alt + Pfeil hoch oder runter)`"
        tabindex="-1"
        @pointerdown.stop="emit('grab', $event)"
      >
        <GripVertical class="size-4" aria-hidden="true" />
      </button>

      <button
        type="button"
        class="touch-hit mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors"
        :class="
          isDone
            ? 'border-success bg-success text-white'
            : isBlocked
              ? 'border-warning text-warning'
              : 'border-muted-foreground/40 hover:border-foreground'
        "
        :aria-label="isDone ? 'Wieder öffnen' : 'Abschliessen'"
        :disabled="complete.isPending.value || reopen.isPending.value"
        @click="toggle"
      >
        <span v-if="isDone" aria-hidden="true" class="text-xs leading-none">✓</span>
      </button>

      <button
        type="button"
        class="min-w-0 flex-1 text-left"
        :aria-keyshortcuts="reorder ? 'Alt+ArrowUp Alt+ArrowDown' : undefined"
        @click="emit('edit', task)"
      >
        <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span
            class="text-sm"
            :class="[
              isDone ? 'text-muted-foreground line-through' : '',
              waiting ? 'text-muted-foreground' : '',
            ]"
          >
            {{ task.title }}
          </span>
        </div>

        <!-- Ein Schritt steht hier allein: wozu er gehört. -->
        <div
          v-if="task.parent"
          class="mt-0.5 truncate text-xs text-muted-foreground"
          data-testid="task-parent"
        >
          {{ task.parent.title }}
        </div>

        <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <TaskTags v-if="TAGS_ENABLED" :color="task.color" :tag-ids="task.tagIds" />

          <!-- Überfällige werden nur farblich markiert, nicht umsortiert. -->
          <span
            v-if="task.latestEndAt"
            :class="task.isOverdue ? 'font-medium text-destructive' : ''"
          >
            bis {{ formatDeadline(task.latestEndAt) }}
          </span>

          <span v-if="task.estimatedDurationMinutes">
            {{ formatDuration(task.estimatedDurationMinutes) }}
          </span>

          <!-- Mögliche Orte: auf dem Handy nur das Symbol. -->
          <span
            v-if="placeLine"
            class="flex min-w-0 items-center gap-1"
            :class="firstPlace?.deleted ? 'line-through opacity-70' : ''"
            :title="
              placesInOrder(task.places, currentPlaceId)
                .map((place) => (place.deleted ? `${place.name} (Papierkorb)` : place.name))
                .join(', ')
            "
            data-testid="task-places"
          >
            <component
              :is="firstPlaceOnline ? Globe : MapPin"
              class="size-3 shrink-0"
              aria-hidden="true"
            />
            <span class="truncate max-sm:sr-only">{{ placeLine }}</span>
          </span>

          <!-- Nach dem Abhaken zählt, was es gekostet hat; davor, was schon
               im Kalender steht. Beides nebeneinander wäre eine Zahlenreihe,
               die niemand mehr liest. -->
          <span v-if="isDone && task.actualDurationMinutes">
            {{ formatDuration(task.actualDurationMinutes) }} gebraucht
          </span>
          <span
            v-else-if="task.plannedMinutes > 0"
            class="flex items-center gap-1"
            title="Im Kalender eingeplant"
          >
            <CalendarClock class="size-3" aria-hidden="true" />
            {{ formatDuration(task.plannedMinutes) }} eingeplant
          </span>

          <span v-if="steps" class="min-w-0 truncate" data-testid="task-steps">{{ steps }}</span>

          <span v-if="waiting" class="min-w-0 break-words">{{ waiting }}</span>
          <span v-else-if="isBlocked" class="text-warning-foreground">
            blockiert durch {{ blockerTitles(openBlockers) }}
          </span>

          <span v-if="task.commentCount > 0">{{ task.commentCount }} Kommentare</span>
        </div>
      </button>

      <!-- Ein Einkauf: der Korb führt direkt in den Ladenmodus — dorthin will,
           wer im Laden steht, nicht in den Aufgabendialog. -->
      <RouterLink
        v-if="task.shopId"
        :to="
          task.shopKind === 'ONLINE'
            ? { name: 'besorgen' }
            : { name: 'besorgen-laden', params: { shopId: task.shopId } }
        "
        class="-my-1 -mr-1 flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        aria-label="Einkaufsliste öffnen"
        :title="task.shopName ? `Einkaufsliste ${task.shopName}` : 'Einkaufsliste öffnen'"
      >
        <ShoppingBasket class="size-4" aria-hidden="true" />
      </RouterLink>

      <a
        v-if="website"
        :href="website"
        target="_blank"
        rel="noopener"
        class="-my-1 -mr-1 flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        :aria-label="`Website von ${task.places.find((p) => p.websiteUrl === website)?.name ?? 'Ort'}`"
        @pointerdown.stop
      >
        <Globe class="size-4" aria-hidden="true" />
      </a>

      <!-- Menü ⋯: der sichere Weg auf dem Handy und ohne Maus. Ein natives
           Auswahlfeld über dem Symbol — auf dem iPhone die gewohnte Auswahl,
           für Tastatur und Vorlesesoftware ohne eigenes ARIA. -->
      <div
        v-if="reorder && reorder.commands.length"
        class="relative -my-1 -mr-1 flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground pointer-coarse:size-11 hover:bg-accent hover:text-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
        @pointerdown.stop
      >
        <Ellipsis class="size-4" aria-hidden="true" />
        <select
          class="absolute inset-0 cursor-pointer opacity-0"
          :aria-label="`${task.title} verschieben`"
          @keydown="onMenuKeydown"
          @pointerdown="onMenuPointerDown"
          @blur="onMenuBlur"
          @change="onMenu"
        >
          <option value="">Verschieben …</option>
          <option v-for="command in reorder.commands" :key="command" :value="command">
            {{ MOVE_COMMAND_LABELS[command] }}
          </option>
        </select>
      </div>
    </div>

    <!-- Rückfrage: Ist-Dauer -->
    <div v-if="askDuration" class="border-t bg-muted/40 px-3 py-2.5">
      <form class="flex flex-wrap items-end gap-2" @submit.prevent="send({})">
        <label class="text-sm">
          <span class="block text-xs text-muted-foreground">Tatsächlich gebraucht (Minuten)</span>
          <input
            v-model="actualMinutes"
            type="number"
            min="1"
            class="mt-1 h-9 w-32 rounded-md border border-input bg-background px-2 text-sm"
          />
        </label>
        <!-- Woher die vorbelegte Zahl kommt. Ohne diesen Satz steht dort eine
             Zahl, die der Benutzer nicht eingetippt hat und nicht einordnen
             kann — und dann bestätigt er sie blind. -->
        <span class="pb-2 text-xs text-muted-foreground">
          <template v-if="task.actualDurationMinutes">zuletzt erfasst</template>
          <template v-else-if="task.suggestedActualDurationMinutes">
            aus {{ formatDuration(task.suggestedActualDurationMinutes) }} eingeplanter Zeit
          </template>
          <template v-else-if="task.estimatedDurationMinutes">
            geschätzt waren {{ formatDuration(task.estimatedDurationMinutes) }}
          </template>
        </span>
        <Button type="submit" size="sm" :loading="complete.isPending.value">Abschliessen</Button>
        <Button type="button" size="sm" variant="ghost" @click="cancel">Abbrechen</Button>
      </form>
    </div>

    <!-- Rückfrage: offene Schritte -->
    <Alert v-if="question?.kind === 'subtasks'" variant="warning" class="mx-3 mb-3">
      <p>{{ question.message }}</p>
      <div class="mt-2 flex flex-wrap gap-2">
        <Button size="sm" @click="send({ completeSubtasks: true })">Alle mit abschliessen</Button>
        <Button size="sm" variant="ghost" @click="cancel">Abbrechen</Button>
      </div>
    </Alert>

    <!-- Rückfrage: Statussperre aus Abhängigkeiten. Andere Fehler zeigen nur die Meldung. -->
    <Alert v-else-if="question" variant="warning" class="mx-3 mb-3">
      <p>{{ question.message }}</p>
      <div class="mt-2 flex flex-wrap gap-2">
        <Button
          v-if="question.kind === 'blocked'"
          size="sm"
          variant="outline"
          @click="send({ overrideDependencyLock: true })"
        >
          Trotzdem abschliessen
        </Button>
        <Button size="sm" variant="ghost" @click="cancel">Abbrechen</Button>
      </div>
    </Alert>
  </div>
</template>
