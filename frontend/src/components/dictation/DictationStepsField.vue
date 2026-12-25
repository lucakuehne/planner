<script setup lang="ts">
import { DICTATION_STEP_TITLE_MAX, type StepLine } from '@planner/shared'
import { ChevronDown, ChevronUp, Plus, X } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import StepFollows from '@/components/task/StepFollows.vue'
import WaitField from '@/components/task/WaitField.vue'
import Button from '@/components/ui/Button.vue'
import {
  appendRow,
  droppedWaitsText,
  hasStep,
  moveRow,
  orderRow,
  removeRow,
  renameRow,
  syncRows,
  type StepRow,
} from '@/lib/dictation-steps'

/**
 * Die Schritte einer Diktat-Karte: ändern, weglassen, ergänzen. Ein
 * geleertes Feld entfernt den Schritt; «Hinzufügen» (oder Enter) hängt einen an.
 * Angelegt werden sie erst mit «Übernehmen».
 *
 * `ordered` (neue Aufgabe): Ab zwei Schritten lassen sie sich umordnen und mit
 * «nach vorherigem» samt Wartezeit verbinden, mit denselben Bedienelementen wie
 * an der Aufgabe. An Bestehendes werden Schritte immer lose angehängt.
 */
const model = defineModel<StepLine[]>({ required: true })
const props = defineProps<{ label?: string; ordered?: boolean }>()

const uid = useId()
const added = ref('')
/** Unter der Zeile, die es betrifft (`rowId`), oder unter «Schritt ergänzen» (`null`). */
const notice = ref<{ text: string; rowId: number | null } | null>(null)
/** Was gerade in einem Schritt steht: Zeichnet eine Antwort im Hintergrund das Feld neu, bleibt es. */
const typing = ref<{ rowId: number; text: string } | null>(null)
const waitFields = ref<Array<InstanceType<typeof WaitField>>>([])
const root = ref<HTMLElement | null>(null)
const addEl = ref<HTMLInputElement | null>(null)

const INPUT =
  'block h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const ARROW =
  'flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-accent hover:text-foreground disabled:opacity-30'
const KNOWN = 'Steht schon in der Liste.'

let lastId = 0
const nextId = () => (lastId += 1)
const rows = ref<StepRow[]>(syncRows([], model.value, nextId))
watch(model, (lines) => {
  rows.value = syncRows(rows.value, lines, nextId)
})
const movable = computed(() => props.ordered && rows.value.length > 1)

function save(next: StepRow[]): void {
  rows.value = next
  model.value = next.map(({ title, after }) => ({ title, after }))
}

function change(row: StepRow, event: Event): void {
  const input = event.target as HTMLInputElement
  const title = input.value.trim()
  notice.value = null
  typing.value = null
  if (title === row.title) return
  if (title === '') {
    save(removeRow(rows.value, row.id))
    return
  }
  if (hasStep(rows.value, title, row.id)) {
    notice.value = { text: KNOWN, rowId: row.id }
    input.value = row.title
    return
  }
  save(renameRow(rows.value, row.id, title))
}

/** Enter bleibt im Feld; war es leer, verschwindet die Zeile samt Fokus. */
function confirm(row: StepRow, index: number, event: Event): void {
  change(row, event)
  if (!rows.value.some((other) => other.id === row.id)) focusAfterRemoval(index)
}

/** Über die Kennung: Ist die Zeile schon weg (Feld geleert), geschieht nichts. */
function remove(row: StepRow, index: number): void {
  notice.value = null
  save(removeRow(rows.value, row.id))
  focusAfterRemoval(index)
}

/** Zum Knopf der nachrückenden Zeile, nicht in ein Feld: auf dem Telefon ginge die Tastatur auf. */
function focusAfterRemoval(index: number): void {
  void nextTick(() => {
    const buttons = root.value?.querySelectorAll<HTMLElement>('[data-step-exit]') ?? []
    buttons[Math.min(index, buttons.length - 1)]?.focus()
  })
}

function order(row: StepRow, after: number | null): void {
  notice.value = null
  save(orderRow(rows.value, row.id, after))
}

/** Der Fokus folgt der Zeile; am Rand ist derselbe Pfeil gesperrt, dann der andere. */
function move(row: StepRow, direction: 'up' | 'down'): void {
  const { rows: next, droppedWaitsAfter } = moveRow(rows.value, row.id, direction)
  const text = droppedWaitsText(droppedWaitsAfter)
  notice.value = text === null ? null : { text, rowId: row.id }
  save(next)
  void nextTick(() => {
    const arrows = root.value?.querySelectorAll<HTMLButtonElement>(
      `[data-step-row="${row.id}"] [data-step-move]:not(:disabled)`,
    )
    const same = [...(arrows ?? [])].find((arrow) => arrow.dataset.stepMove === direction)
    ;(same ?? arrows?.[0])?.focus()
  })
}

/** Alt + ↑/↓ wie bei den Schritten der Aufgabe; in Text- und Auswahlfeldern gehört die Taste diesen. */
function onKeydown(event: KeyboardEvent, row: StepRow): void {
  if (!movable.value || !event.altKey) return
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
  const target = event.target as HTMLElement | null
  if (target?.matches('select, textarea, input:not([type="checkbox"])')) return
  event.preventDefault()
  settleAll(null)
  move(row, event.key === 'ArrowUp' ? 'up' : 'down')
}

function add(): void {
  const title = added.value.trim()
  notice.value = null
  if (title === '') return
  if (hasStep(rows.value, title)) {
    notice.value = { text: KNOWN, rowId: null }
    return
  }
  save(appendRow(rows.value, nextId(), title))
  added.value = ''
}

function addAndStay(): void {
  settle()
  add()
  addEl.value?.focus()
}

// ── Getipptes beim Verlassen des Felds ergänzen ──────────────────────────────

/*
 * Ein getippter Punkt soll mit «Übernehmen» nicht verloren gehen. Die neue
 * Zeile schiebt aber alles darunter nach unten; käme sie schon beim Drücken,
 * träfe das Loslassen den gedrückten Knopf nicht mehr. Deshalb erst mit dem
 * Klick (vor dem Knopf selbst, `capture`) oder, ohne Klick, kurz danach.
 */
const SETTLE_MS = 100
let pressed = false
let waiting = false
let timer: ReturnType<typeof setTimeout> | undefined

function settle(): void {
  clearTimeout(timer)
  if (!waiting) return
  waiting = false
  add()
}
/** Ein Klick anderswohin: Getipptes gilt, der Schritt wie die freie Wartezeit. */
function onClick(event: MouseEvent): void {
  settleAll(event.target)
}
function settleAll(to: EventTarget | null): void {
  settle()
  for (const field of waitFields.value) field.settle(to)
}
function settleSoon(): void {
  clearTimeout(timer)
  timer = setTimeout(settle, SETTLE_MS)
}
function leave(): void {
  waiting = true
  if (!pressed) settleSoon()
}
function onPress(): void {
  pressed = true
}
function onRelease(): void {
  pressed = false
  if (waiting) settleSoon()
}

onMounted(() => {
  window.addEventListener('pointerdown', onPress, true)
  window.addEventListener('pointerup', onRelease, true)
  window.addEventListener('pointercancel', onRelease, true)
  window.addEventListener('click', onClick, true)
})
onBeforeUnmount(() => {
  settleAll(null)
  window.removeEventListener('pointerdown', onPress, true)
  window.removeEventListener('pointerup', onRelease, true)
  window.removeEventListener('pointercancel', onRelease, true)
  window.removeEventListener('click', onClick, true)
})
</script>

<template>
  <fieldset ref="root" class="min-w-0 space-y-2" data-testid="dictation-steps">
    <legend class="text-xs text-muted-foreground">{{ props.label ?? 'Schritte' }}</legend>
    <div
      v-for="(row, index) in rows"
      :key="row.id"
      :data-step-row="row.id"
      @keydown="onKeydown($event, row)"
    >
      <div class="flex items-center gap-1">
        <input
          :value="typing?.rowId === row.id ? typing.text : row.title"
          :class="INPUT"
          :maxlength="DICTATION_STEP_TITLE_MAX"
          :aria-label="`Schritt ${index + 1}`"
          @input="typing = { rowId: row.id, text: ($event.target as HTMLInputElement).value }"
          @change="change(row, $event)"
          @blur="typing = null"
          @keydown.enter.prevent="confirm(row, index, $event)"
        />
        <!-- Der erste kann nur nach unten: Dafür braucht er keine zweite Zeile. -->
        <button
          v-if="movable && index === 0"
          type="button"
          :class="ARROW"
          class="text-muted-foreground"
          :aria-label="`${row.title}: eins runter`"
          aria-keyshortcuts="Alt+ArrowDown"
          data-step-move="down"
          @click="move(row, 'down')"
        >
          <ChevronDown class="size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-accent"
          :aria-label="`Schritt «${row.title}» entfernen`"
          data-step-exit
          @click="remove(row, index)"
        >
          <X class="size-4" aria-hidden="true" />
        </button>
      </div>
      <!-- Schmal rutscht die Wartezeit unter das Kästchen und die Pfeile. -->
      <div
        v-if="movable && index > 0"
        class="flex min-w-0 flex-wrap items-center gap-x-3 text-xs text-muted-foreground"
      >
        <StepFollows
          class="min-h-11"
          :title="row.title"
          :checked="row.after !== null"
          @change="order(row, ($event.target as HTMLInputElement).checked ? 0 : null)"
        />
        <WaitField
          v-if="row.after !== null"
          ref="waitFields"
          :key="rows[index - 1]!.id"
          class="max-sm:order-last max-sm:w-full"
          :label="`Wartezeit nach «${rows[index - 1]!.title}»`"
          :minutes="row.after || null"
          :save="async (minutes) => order(row, minutes ?? 0)"
          short
        />
        <div class="ml-auto flex">
          <button
            type="button"
            :class="ARROW"
            :aria-label="`${row.title}: eins hoch`"
            aria-keyshortcuts="Alt+ArrowUp"
            data-step-move="up"
            @click="move(row, 'up')"
          >
            <ChevronUp class="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            :class="ARROW"
            :disabled="index === rows.length - 1"
            :aria-label="`${row.title}: eins runter`"
            aria-keyshortcuts="Alt+ArrowDown"
            data-step-move="down"
            @click="move(row, 'down')"
          >
            <ChevronDown class="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>
      <!-- Sichtbar dort, wo man gerade ist; vorgelesen wird der Bereich unten. -->
      <p
        v-if="notice?.rowId === row.id"
        class="break-words text-xs text-muted-foreground"
        aria-hidden="true"
      >
        {{ notice.text }}
      </p>
    </div>
    <div class="flex items-center gap-1">
      <input
        ref="addEl"
        v-model="added"
        :class="INPUT"
        :maxlength="DICTATION_STEP_TITLE_MAX"
        placeholder="Schritt ergänzen"
        aria-label="Schritt ergänzen"
        :aria-describedby="notice?.rowId === null ? `${uid}-notice` : undefined"
        enterkeyhint="done"
        @keydown.enter.prevent="addAndStay"
        @blur="leave"
      />
      <!-- mousedown.prevent: Der Fokus bleibt im Feld, der Klick ergänzt selbst. -->
      <Button
        type="button"
        variant="outline"
        class="size-11 shrink-0 p-0"
        aria-label="Hinzufügen"
        data-step-exit
        @mousedown.prevent
        @click="addAndStay"
      >
        <Plus class="size-4" aria-hidden="true" />
      </Button>
    </div>
    <!-- Immer im Dokument, auch leer: Nur so lesen Vorleseprogramme neue Hinweise vor. -->
    <p
      :id="`${uid}-notice`"
      :class="notice?.rowId === null ? 'text-xs text-muted-foreground' : 'sr-only'"
      role="status"
    >
      {{ notice?.text }}
    </p>
  </fieldset>
</template>
