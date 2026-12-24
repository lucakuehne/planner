<script setup lang="ts">
import { DICTATION_STEP_TITLE_MAX } from '@planner/shared'
import { Plus, X } from 'lucide-vue-next'
import { nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import { hasStep, removeRow, renameRow, syncRows, type StepRow } from '@/lib/dictation-steps'

/**
 * Die Unteraufgaben einer Diktat-Karte: ändern, weglassen, ergänzen. Ein
 * geleertes Feld entfernt den Punkt; «Hinzufügen» (oder Enter) hängt einen an.
 * Angelegt werden sie erst mit «Übernehmen».
 */
const model = defineModel<string[]>({ required: true })
const props = defineProps<{ label?: string }>()

const uid = useId()
const added = ref('')
const notice = ref('')
const root = ref<HTMLElement | null>(null)
const addEl = ref<HTMLInputElement | null>(null)

const INPUT =
  'block h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const KNOWN = 'Steht schon in der Liste.'

let lastId = 0
const nextId = () => (lastId += 1)
const rows = ref<StepRow[]>(syncRows([], model.value, nextId))
watch(model, (titles) => {
  rows.value = syncRows(rows.value, titles, nextId)
})
function save(next: StepRow[]): void {
  rows.value = next
  model.value = next.map((row) => row.text)
}

function change(row: StepRow, event: Event): void {
  const input = event.target as HTMLInputElement
  const title = input.value.trim()
  notice.value = ''
  if (title === row.text) return
  if (title === '') {
    save(removeRow(rows.value, row.id))
    return
  }
  if (hasStep(rows.value, title, row.id)) {
    notice.value = KNOWN
    input.value = row.text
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
  notice.value = ''
  save(removeRow(rows.value, row.id))
  focusAfterRemoval(index)
}

/** Zum Knopf der nachrückenden Zeile, nicht in ein Feld: auf dem Telefon ginge die Tastatur auf. */
function focusAfterRemoval(index: number): void {
  void nextTick(() => {
    const buttons = root.value?.querySelectorAll<HTMLElement>('button') ?? []
    buttons[Math.min(index, buttons.length - 1)]?.focus()
  })
}

function add(): void {
  const title = added.value.trim()
  notice.value = ''
  if (title === '') return
  if (hasStep(rows.value, title)) {
    notice.value = KNOWN
    return
  }
  save([...rows.value, { id: nextId(), text: title }])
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
  window.addEventListener('click', settle, true)
})
onBeforeUnmount(() => {
  settle()
  window.removeEventListener('pointerdown', onPress, true)
  window.removeEventListener('pointerup', onRelease, true)
  window.removeEventListener('pointercancel', onRelease, true)
  window.removeEventListener('click', settle, true)
})
</script>

<template>
  <fieldset ref="root" class="min-w-0 space-y-2" data-testid="dictation-steps">
    <legend class="text-xs text-muted-foreground">{{ props.label ?? 'Unteraufgaben' }}</legend>
    <div v-for="(row, index) in rows" :key="row.id" class="flex items-center gap-1">
      <input
        :value="row.text"
        :class="INPUT"
        :maxlength="DICTATION_STEP_TITLE_MAX"
        :aria-label="`Unteraufgabe ${index + 1}`"
        @change="change(row, $event)"
        @keydown.enter.prevent="confirm(row, index, $event)"
      />
      <button
        type="button"
        class="flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-accent"
        :aria-label="`Unteraufgabe «${row.text}» entfernen`"
        @click="remove(row, index)"
      >
        <X class="size-4" aria-hidden="true" />
      </button>
    </div>
    <div class="flex items-center gap-1">
      <input
        ref="addEl"
        v-model="added"
        :class="INPUT"
        :maxlength="DICTATION_STEP_TITLE_MAX"
        placeholder="Unteraufgabe ergänzen"
        aria-label="Unteraufgabe ergänzen"
        :aria-describedby="notice ? `${uid}-notice` : undefined"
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
        @mousedown.prevent
        @click="addAndStay"
      >
        <Plus class="size-4" aria-hidden="true" />
      </Button>
    </div>
    <p v-if="notice" :id="`${uid}-notice`" class="text-xs text-muted-foreground" role="status">
      {{ notice }}
    </p>
  </fieldset>
</template>
