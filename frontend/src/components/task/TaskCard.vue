<script setup lang="ts">
import type { TaskDto } from '@planner/shared'
import { Globe, GripVertical, MapPin } from 'lucide-vue-next'
import { computed } from 'vue'
import StepsLine from '@/components/task/StepsLine.vue'
import TaskTags from '@/components/task/TaskTags.vue'
import { TAGS_ENABLED } from '@/lib/features'
import type { BoardColumn } from '@/composables/useBoardColumns'
import { formatDeadline } from '@/composables/useFormat'
import { livePlacesFirst, placesSummary } from '@/lib/places'
import { useNow } from '@/composables/useNow'
import { blockerTitles, currentBlockers, stepsSummary, waitingText } from '@/lib/steps'
import { MOVE_COMMAND_LABELS, type MoveCommand } from '@/lib/task-order'

/**
 * Eine Aufgabe als Karte im Board.
 *
 * Bewusst knapper als die Listenzeile: eine Spalte ist schmal, und eine Karte,
 * die alles zeigt, zeigt am Ende nichts. Hier steht nur, was beim Sortieren
 * durch Status hilft.
 *
 * **Drei Wege zum selben Ziel, eine Funktion dahinter:** ziehen am Griff,
 * wählen im Auswahlfeld, oder den Dialog öffnen. Das Auswahlfeld ist nicht
 * bloss ein Notbehelf für schmale Schirme — es ist der Weg ohne Maus, und ein
 * natives `select` kann Tastatur, Vorlesesoftware und Schaltersteuerung
 * bereits vollständig, ohne dass jemand ARIA dafür schreibt.
 *
 * Kein Abhak-Knopf: „Erledigt" ist hier eine Spalte. Ein zweiter Weg mit
 * **anderem** Verhalten — Abhaken schliesst Schritte mit und fragt nach
 * der Ist-Dauer, ein Statuswechsel nicht — wäre eine Falle, keine Bequemlichkeit.
 */
const props = defineProps<{
  task: TaskDto
  dragging?: boolean
  movable?: boolean
  /** Wohin diese Karte überhaupt kann. Leer heisst: nirgendwohin. */
  targets?: BoardColumn[]
  /**
   * Umsortieren in der eigenen Spalte ohne Ziehen (Entwurf Orte, 7.3): die
   * Befehle, die hier etwas bewirken. Dazu Alt + ↑/↓ auf dem Titel.
   */
  orderCommands?: MoveCommand[]
}>()

const emit = defineEmits<{
  open: []
  move: [columnKey: string]
  reorder: [command: MoveCommand]
  grab: [PointerEvent]
}>()

const ORDER_PREFIX = 'order:'

function onTitleKeydown(event: KeyboardEvent): void {
  if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
  const command: MoveCommand = event.key === 'ArrowUp' ? 'up' : 'down'
  if (!props.orderCommands?.includes(command)) return
  event.preventDefault()
  emit('reorder', command)
}

const openBlockers = computed(() => currentBlockers(props.task))
const now = useNow()
/** «ab 11:10», wenn nur noch die Zeit fehlt; offene Vorgänger zeigt «blockiert». */
const waiting = computed(() =>
  openBlockers.value.length > 0 ? null : waitingText(props.task, now.value),
)
const steps = computed(() => stepsSummary(props.task, now.value))
const placeLine = computed(() => placesSummary(props.task.places))
const firstPlace = computed(() => livePlacesFirst(props.task.places)[0])

function onSelect(event: Event): void {
  const select = event.target as HTMLSelectElement
  if (select.value.startsWith(ORDER_PREFIX)) {
    emit('reorder', select.value.slice(ORDER_PREFIX.length) as MoveCommand)
  } else if (select.value) {
    emit('move', select.value)
  }
  // Zurück auf den leeren Eintrag: das Feld ist ein Befehl, keine Anzeige.
  select.value = ''
}
</script>

<template>
  <article
    data-card
    :data-task-id="task.id"
    class="rounded-md border bg-card shadow-sm transition-shadow hover:shadow"
    :class="dragging ? 'opacity-40' : ''"
  >
    <div class="flex items-start gap-1 p-2.5">
      <!-- Nur der Griff nimmt den Zeiger, nicht die ganze Karte: sonst wird
           jeder Versuch zu klicken zu einem Ziehen. `touch-none` ist der Punkt,
           an dem Ziehen auf dem Telefon überhaupt erst funktioniert — ohne das
           scrollt der Browser und schickt sofort `pointercancel`.
           Nur das Aufnehmen wird hier gebunden: Bewegung und Loslassen hängen
           am Fenster, weil das Loslassen über der Zielspalte geschieht. -->
      <button
        v-if="movable"
        class="-ml-1 mt-0.5 shrink-0 cursor-grab touch-none rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
        :aria-label="`${task.title} verschieben`"
        tabindex="-1"
        @pointerdown="emit('grab', $event)"
      >
        <GripVertical class="size-4" aria-hidden="true" />
      </button>

      <div class="min-w-0 flex-1">
        <button
          class="line-clamp-2 w-full text-left text-sm leading-snug"
          :class="waiting ? 'text-muted-foreground' : ''"
          :aria-keyshortcuts="orderCommands?.length ? 'Alt+ArrowUp Alt+ArrowDown' : undefined"
          @click="emit('open')"
          @keydown="onTitleKeydown"
        >
          {{ task.title }}
        </button>

        <div
          class="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"
        >
          <!-- Überfällige werden nur farblich markiert, nicht umsortiert. -->
          <span
            v-if="task.latestEndAt"
            :class="task.isOverdue ? 'font-medium text-destructive' : ''"
          >
            bis {{ formatDeadline(task.latestEndAt) }}
          </span>

          <TaskTags v-if="TAGS_ENABLED" :color="task.color" :tag-ids="task.tagIds" compact />

          <span
            v-if="placeLine"
            class="flex min-w-0 items-center gap-1"
            :class="firstPlace?.deleted ? 'line-through opacity-70' : ''"
          >
            <component
              :is="firstPlace?.kind === 'ONLINE' ? Globe : MapPin"
              class="size-3 shrink-0"
              aria-hidden="true"
            />
            <span class="truncate">{{ placeLine }}</span>
          </span>

          <StepsLine v-if="steps" :summary="steps" />

          <span
            v-if="openBlockers.length"
            class="text-warning-foreground"
            :title="blockerTitles(openBlockers)"
          >
            blockiert
          </span>
          <span v-else-if="waiting">{{ waiting }}</span>
        </div>
      </div>
    </div>

    <!-- Der Weg ohne Maus. Ein Befehlsfeld, keine Zustandsanzeige: es steht
         immer auf dem leeren Eintrag und setzt sich danach zurück. -->
    <div v-if="movable && (targets?.length || orderCommands?.length)" class="border-t px-2 py-1">
      <select
        class="w-full bg-transparent text-xs text-muted-foreground"
        :aria-label="`${task.title} verschieben`"
        data-testid="task-card-move"
        @change="onSelect"
      >
        <option value="">Verschieben …</option>
        <optgroup v-if="orderCommands?.length" label="In dieser Spalte">
          <option
            v-for="command in orderCommands"
            :key="command"
            :value="`${ORDER_PREFIX}${command}`"
          >
            {{ MOVE_COMMAND_LABELS[command] }}
          </option>
        </optgroup>
        <optgroup v-if="targets?.length" label="In die Spalte">
          <option v-for="target in targets" :key="target.key" :value="target.key">
            {{ target.label }}
          </option>
        </optgroup>
      </select>
    </div>
  </article>
</template>
