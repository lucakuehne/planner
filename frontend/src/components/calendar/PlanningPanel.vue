<script setup lang="ts">
import { isOverdue, NEUTRAL_COLOR, type TaskDto } from '@planner/shared'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, GripVertical } from 'lucide-vue-next'
import { computed, nextTick, ref, watch } from 'vue'
import { useTasks } from '@/api/queries'
import Button from '@/components/ui/Button.vue'
import { blockForSlot, DEFAULT_PLAN_MINUTES, useDragToPlan } from '@/composables/useDragToPlan'
import { TAGS_ENABLED } from '@/lib/features'
import {
  formatDeadline,
  formatDuration,
  formatTime,
  formatWeekday,
  formatDayMonth,
} from '@/composables/useFormat'

/**
 * „Zu planen": offene Aufgaben ohne Zeitblock, neben dem Aufgaben-Kalender.
 *
 * Früher standen hier „Ohne Termin" und in einer eigenen Ansicht „Planen"
 * die „ungeplanten" Aufgaben — zwei Listen, deren Unterschied niemand
 * erklären konnte. Die Frage, die beide beantworten sollten, ist dieselbe:
 * **Was muss ich mir noch in den Kalender legen?** Das ist jede offene
 * Aufgabe ohne Zeitblock, ob sie eine Deadline hat oder nicht. Die Deadline
 * steht deshalb am Eintrag, statt über die Zugehörigkeit zur Liste zu
 * entscheiden.
 *
 * Sortiert nach Deadline, Aufgaben ganz ohne Datum zuletzt — das Dringende
 * oben. Das erledigt der Server (`dueDate` sortiert `NULLS LAST`); bei gleicher
 * Frist gilt die eigene Reihenfolge. Ein Schritt ohne eigene Frist zeigt die
 * seiner Elternaufgabe und steht an deren Stelle.
 *
 * Aufgaben der obersten Ebene; Schritte werden über ihre Elternaufgabe
 * geplant. Ausnahme ist ein Ablauf (Schritte, die aufeinander warten): Dort
 * stehen statt der Elternaufgabe die Schritte, die jetzt an der Reihe sind,
 * mit dem Titel der Elternaufgabe darunter (`forPlanning`, entscheidet der
 * Server; `docs/entwurf-mehrteilige-aufgaben.md`, 7.4).
 *
 * Ein Klick öffnet die Aufgabe, ein Zug in eine Stunde legt einen Zeitblock
 * an. Das Anlegen selbst macht die Ansicht — dort laufen auch die übrigen
 * Änderungen am Kalender und ihre Fehlermeldungen zusammen.
 */
const props = defineProps<{
  /** Der Tag aus der Adresse — derselbe Filter wie im Raster daneben. */
  tagId: string
  /** Hat das Raster Stunden? Im Monat gibt es nichts, wohin man ziehen könnte. */
  plannable: boolean
  /** Gerade eingeplant, aber die Liste ist noch nicht nachgeladen. */
  hiddenTaskIds: readonly string[]
}>()
const emit = defineEmits<{
  select: [TaskDto]
  plan: [{ taskId: string; startsAt: string; endsAt: string }]
  switchToWeek: []
}>()

const tasks = useTasks(() => ({
  includeCompleted: false,
  forPlanning: true,
  ...(props.tagId ? { tagIds: [props.tagId] } : {}),
  sort: 'dueDate',
  limit: 200,
}))

/**
 * Ohne Zeitblock und noch offen.
 *
 * Auf dem Client gefiltert: die Schnittstelle kennt keinen Filter „ohne
 * Zeitblock". Erledigte blendet sie zwar schon aus; die Prüfung bleibt
 * trotzdem stehen, damit eine abgebrochene Aufgabe hier nie auftaucht, falls
 * sich die Vorgabe des Servers einmal ändert.
 */
const items = computed(() =>
  (tasks.data.value?.items ?? []).filter(
    (task) =>
      task.plannedMinutes === 0 &&
      !props.hiddenTaskIds.includes(task.id) &&
      task.statusCategory !== 'DONE' &&
      task.statusCategory !== 'CANCELLED',
  ),
)
/** Bei mehr als 200 offenen Aufgaben ist die Liste abgeschnitten — das soll die Zahl sagen. */
const truncated = computed(() => Boolean(tasks.data.value?.nextCursor))
const count = computed(() => `${items.value.length}${truncated.value ? '+' : ''}`)

// ── Ziehen und Klicken ──────────────────────────────────────────────────────

const drag = useDragToPlan({
  onDrop: (task, slot) => emit('plan', { taskId: task.id, ...blockForSlot(task, slot) }),
})

/**
 * Mit der Maus zieht der ganze Eintrag; mit dem Finger nur der Griff.
 *
 * Auf dem Telefon muss sich die Liste mit dem Finger scrollen lassen. Läge
 * `touch-action: none` auf dem ganzen Eintrag, wäre jede Berührung ein Zug und
 * die Liste nicht mehr zu bewegen.
 */
function onPointerDown(event: PointerEvent, task: TaskDto): void {
  if (!props.plannable) return
  if (event.pointerType === 'touch' && !(event.target as Element).closest('[data-drag-handle]')) {
    return
  }
  drag.start(event, task)
}

/** Die Frist der Elternaufgabe, solange der Schritt keine eigene hat. */
function parentDeadline(task: TaskDto): string | null {
  return task.latestEndAt ? null : (task.parent?.latestEndAt ?? null)
}

function onClick(task: TaskDto): void {
  if (drag.consumeClick()) return
  emit('select', task)
}

const ghostSlot = computed(() => {
  const slot = drag.target.value
  const task = drag.dragging.value
  if (!slot || !task) return ''
  const block = blockForSlot(task, slot)
  return `${formatWeekday(block.startsAt)} ${formatDayMonth(block.startsAt)}, ${formatTime(block.startsAt)}–${formatTime(block.endsAt)}`
})

// ── Auf- und zuklappen ──────────────────────────────────────────────────────

/**
 * Auf- oder zugeklappt — über Sitzungen hinweg gemerkt.
 *
 * Ein Wert für Telefon und Rechner. Ohne gespeicherte Wahl ist der Bereich auf
 * dem Rechner offen, wo er als Spalte Platz hat, und auf dem Telefon zu, wo er
 * unter einem langen Raster stünde. Die Wahl vom früheren „Ohne Termin" gilt
 * weiter — es ist derselbe Platz.
 */
const STORAGE_KEY = 'planner.zuPlanen'
const LEGACY_STORAGE_KEY = 'planner.ohneTermin'
const narrow = window.matchMedia('(max-width: 767px)').matches

function readStored(): boolean | null {
  // Der Speicher kann werfen — privates Fenster, blockierte Website-Daten.
  try {
    const value =
      window.localStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_STORAGE_KEY)
    return value === 'offen' ? true : value === 'zu' ? false : null
  } catch {
    return null
  }
}

const open = ref(readStored() ?? !narrow)

watch(open, (value) => {
  try {
    window.localStorage.setItem(STORAGE_KEY, value ? 'offen' : 'zu')
  } catch {
    // Nicht schreibbar: die Wahl gilt dann nur bis zum Neuladen.
  }
})

/**
 * Auf- und zuklappen, ohne den Fokus zu verlieren.
 *
 * Auf dem Rechner verschwindet beim Zuklappen der Knopf, auf dem der Fokus
 * liegt (der Bereich wird `md:hidden`), und beim Aufklappen der Streifen. Der
 * Fokus fiele dann auf den Seitenanfang. Er wandert deshalb zum Gegenstück.
 * Auf dem Telefon ist der Streifen nie sichtbar; `focus()` auf ein
 * verborgenes Element tut nichts, und der Fokus bleibt auf dem Kopf.
 */
const stripButton = ref<HTMLButtonElement | null>(null)
const headerButton = ref<HTMLButtonElement | null>(null)

function toggle(): void {
  open.value = !open.value
  void nextTick(() => (open.value ? headerButton : stripButton).value?.focus())
}
</script>

<template>
  <!-- Zugeklappt auf dem Rechner: ein schmaler Streifen, damit das Raster
       daneben die volle Breite bekommt und der Bereich trotzdem auffindbar
       bleibt. -->
  <button
    v-if="!open"
    ref="stripButton"
    type="button"
    class="hidden w-10 shrink-0 flex-col items-center gap-2 rounded-lg border bg-card py-3 text-xs text-muted-foreground hover:bg-accent md:flex"
    :aria-label="`Zu planen (${count}) aufklappen`"
    aria-expanded="false"
    @click="toggle"
  >
    <ChevronLeft class="size-4" aria-hidden="true" />
    <span class="font-medium tabular-nums text-foreground">{{ count }}</span>
    <span class="[writing-mode:vertical-rl]">Zu planen</span>
  </button>

  <section
    class="shrink-0 rounded-lg border bg-card md:w-72"
    :class="open ? '' : 'md:hidden'"
    aria-labelledby="planning-heading"
    data-testid="planning-panel"
  >
    <h2 id="planning-heading" class="text-sm">
      <button
        ref="headerButton"
        type="button"
        class="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left max-md:min-h-11"
        :aria-expanded="open"
        aria-controls="planning-list"
        @click="toggle"
      >
        <span class="font-semibold">
          Zu planen
          <span class="ml-1 font-normal tabular-nums text-muted-foreground">{{ count }}</span>
        </span>
        <!-- Auf dem Telefon klappt der Bereich nach unten auf, auf dem Rechner
             zur Seite weg. -->
        <ChevronRight class="hidden size-4 text-muted-foreground md:block" aria-hidden="true" />
        <component
          :is="open ? ChevronUp : ChevronDown"
          class="size-4 text-muted-foreground md:hidden"
          aria-hidden="true"
        />
      </button>
    </h2>

    <div
      v-if="open"
      id="planning-list"
      class="border-t md:max-h-[calc(100dvh-14rem)] md:overflow-y-auto"
    >
      <!-- Im Monat gibt es keine Stunde, in die man ziehen könnte. Statt den
           Zug still ins Leere laufen zu lassen, sagt der Bereich, wo es geht. -->
      <div
        v-if="!plannable"
        class="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs text-muted-foreground"
      >
        <span class="min-w-0 flex-1">Einplanen geht in der Woche oder am Tag.</span>
        <Button variant="outline" size="sm" @click="emit('switchToWeek')">Zur Woche</Button>
      </div>

      <p v-if="tasks.isPending.value" class="px-3 py-4 text-sm text-muted-foreground">
        Wird geladen …
      </p>
      <p v-else-if="tasks.isError.value" class="px-3 py-4 text-sm text-destructive">
        Die Aufgaben liessen sich nicht laden.
      </p>
      <p v-else-if="!items.length" class="px-3 py-4 text-sm text-muted-foreground">
        Alles eingeplant.
      </p>
      <ul v-else>
        <li v-for="task in items" :key="task.id">
          <button
            type="button"
            class="flex w-full items-start gap-2 px-3 py-1.5 text-left text-sm hover:bg-accent max-md:min-h-11"
            :class="[
              plannable ? 'md:cursor-grab' : '',
              drag.dragging.value?.id === task.id ? 'opacity-40' : '',
            ]"
            @pointerdown="onPointerDown($event, task)"
            @click="onClick(task)"
          >
            <!-- Der Griff: auf dem Telefon die einzige Stelle, an der ein Zug
                 beginnt — `touch-none` nimmt dem Browser hier das Scrollen. -->
            <span
              v-if="plannable"
              data-drag-handle
              class="-ml-1 mt-0.5 shrink-0 cursor-grab touch-none text-muted-foreground max-md:p-1"
              aria-hidden="true"
            >
              <GripVertical class="size-4" />
            </span>
            <span
              v-if="TAGS_ENABLED"
              class="mt-1.5 size-2 shrink-0 rounded-full"
              :style="{ backgroundColor: task.color ?? NEUTRAL_COLOR }"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1">
              <span class="block truncate">{{ task.title }}</span>
              <span v-if="task.parent" class="block truncate text-xs text-muted-foreground">
                {{ task.parent.title }}
              </span>
              <span
                v-if="parentDeadline(task)"
                class="block truncate text-xs text-muted-foreground"
                :class="
                  isOverdue(new Date(parentDeadline(task)!), new Date())
                    ? 'font-medium text-destructive'
                    : ''
                "
                data-testid="planning-parent-deadline"
              >
                {{
                  isOverdue(new Date(parentDeadline(task)!), new Date()) ? 'überfällig, ' : ''
                }}Aufgabe bis {{ formatDeadline(parentDeadline(task)!) }}
              </span>
              <span
                v-if="task.latestEndAt || task.estimatedDurationMinutes"
                class="flex flex-wrap gap-x-2 text-xs text-muted-foreground"
              >
                <span
                  v-if="task.latestEndAt"
                  :class="task.isOverdue ? 'font-medium text-destructive' : ''"
                >
                  {{ task.isOverdue ? 'überfällig, ' : '' }}bis
                  {{ formatDeadline(task.latestEndAt) }}
                </span>
                <span v-if="task.estimatedDurationMinutes">
                  {{ formatDuration(task.estimatedDurationMinutes) }}
                </span>
              </span>
            </span>
          </button>
        </li>
      </ul>
    </div>
  </section>

  <!-- Der Geist folgt dem Zeiger und ist durchlässig, sonst träfe die
       Zielprüfung immer nur ihn selbst. Er nennt die Stunde, auf die die
       Aufgabe fiele — das Raster selbst zeigt beim Ziehen noch nichts an. -->
  <Teleport to="body">
    <div
      v-if="drag.dragging.value"
      class="pointer-events-none fixed z-50 w-56 rotate-2 rounded-md border bg-card p-2 text-sm shadow-lg"
      :style="{ left: `${drag.pointer.value.x + 8}px`, top: `${drag.pointer.value.y + 8}px` }"
    >
      <span class="block truncate">{{ drag.dragging.value.title }}</span>
      <span v-if="drag.dragging.value.parent" class="block truncate text-xs text-muted-foreground">
        {{ drag.dragging.value.parent.title }}
      </span>
      <span class="block text-xs text-muted-foreground">
        {{
          ghostSlot ||
          `${formatDuration(drag.dragging.value.estimatedDurationMinutes || DEFAULT_PLAN_MINUTES)} — in eine Stunde ziehen`
        }}
      </span>
    </div>
  </Teleport>
</template>
