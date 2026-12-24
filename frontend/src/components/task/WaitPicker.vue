<script setup lang="ts">
import type { TaskBlockerDto } from '@planner/shared'
import { computed, nextTick, ref, useId, watch } from 'vue'
import { ApiError } from '@/api/client'
import { useUpdateDependency } from '@/api/queries'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { useSelectKeyGuard } from '@/composables/useSelectKeyGuard'
import { parseWait, splitWait, WAIT_UNITS, waitOptions } from '@/lib/wait'

/**
 * «Wartezeit nach «Waschen»»: wie lange nach diesem Vorgänger die Aufgabe
 * bereit ist (`docs/entwurf-mehrteilige-aufgaben.md`, 7.1 und 18). Dasselbe
 * Feld bei den Schritten und unter «Blockiert von»; eine Auswahl wirkt sofort.
 */
const props = defineProps<{
  taskId: string
  blocker: TaskBlockerDto
  disabled?: boolean
  /** Nur «Wartezeit» zeigen, wo der Vorgänger schon danebensteht. Vorgelesen wird er immer. */
  short?: boolean
}>()

/** Damit eine Rückfrage mit der alten Uhrzeit verschwindet. */
const emit = defineEmits<{ saved: [] }>()

const NONE = ''
const OTHER = 'andere'

const update = useUpdateDependency()
const selectId = useId()
const errorId = useId()
const select = ref<HTMLSelectElement | null>(null)
/** Sonst speicherte unter Windows jeder Druck auf ↓ einen Zwischenwert. */
const guard = useSelectKeyGuard()
const error = ref('')

/** Gespeichert, aber noch nicht neu geladen: So springt das Feld nicht kurz zurück. */
const saved = ref<{ minutes: number | null } | null>(null)
watch(
  () => props.blocker.waitMinutes,
  () => (saved.value = null),
)
const current = computed(() => (saved.value ? saved.value.minutes : props.blocker.waitMinutes))
const options = computed(() => waitOptions(current.value))

const customOpen = ref(false)
const amount = ref('')
const unitMinutes = ref(1)

const label = computed(() => `Wartezeit nach «${props.blocker.title}»`)
const shown = computed(() => (customOpen.value ? OTHER : String(current.value ?? NONE)))

async function save(minutes: number | null): Promise<void> {
  error.value = ''
  if (minutes !== current.value) {
    const previous = saved.value
    saved.value = { minutes }
    try {
      await update.mutateAsync({
        id: props.taskId,
        blockedByTaskId: props.blocker.id,
        waitMinutes: minutes,
      })
      emit('saved')
    } catch (caught) {
      saved.value = previous
      error.value =
        caught instanceof ApiError ? caught.message : 'Die Wartezeit wurde nicht gespeichert.'
      await restoreFocus()
      return
    }
  }
  // Zuerst zu: Erst damit verliert das Zahlenfeld den Fokus.
  customOpen.value = false
  await restoreFocus()
}

/** Gesperrt oder ausgeblendet verlor das Bedienelement den Fokus. */
async function restoreFocus(): Promise<void> {
  await nextTick()
  if (document.activeElement === document.body) select.value?.focus()
}

function onSelect(): void {
  guard.closed()
  const value = select.value?.value ?? NONE
  error.value = ''
  if (value === OTHER) {
    // Bewusst ohne Fokus ins Feld: Auf dem Handy ginge sonst die Tastatur auf.
    const start = splitWait(current.value)
    amount.value = start.amount
    unitMinutes.value = start.unitMinutes
    customOpen.value = true
    return
  }
  customOpen.value = false
  void save(value === NONE ? null : Number(value))
}

function applyCustom(): void {
  const parsed = parseWait(amount.value, unitMinutes.value)
  if ('error' in parsed) error.value = parsed.error
  else void save(parsed.minutes)
}
</script>

<template>
  <div class="min-w-0 max-w-full text-xs text-muted-foreground" data-testid="wait-picker">
    <div class="flex min-w-0 items-center gap-2">
      <label :for="selectId" class="min-w-0 truncate" :title="label">
        {{ short ? 'Wartezeit' : label }}
      </label>
      <select
        :id="selectId"
        ref="select"
        class="h-8 shrink-0 rounded-md border border-input bg-background px-2 text-xs text-foreground disabled:opacity-50 max-md:text-base pointer-coarse:h-11"
        :value="shown"
        :disabled="disabled || update.isPending.value"
        :aria-label="label"
        v-on="guard.listeners"
        @change="onSelect"
      >
        <option
          v-for="option in options"
          :key="String(option.minutes)"
          :value="String(option.minutes ?? NONE)"
        >
          {{ option.label }}
        </option>
        <option :value="OTHER">andere …</option>
      </select>
    </div>

    <form
      v-if="customOpen"
      class="flex flex-wrap items-center gap-2 py-1"
      novalidate
      @submit.prevent="applyCustom"
    >
      <!-- `inputmode` fällt auf das Feld durch: Zifferntastatur auf dem Handy. -->
      <Input
        v-model="amount"
        class="w-20 md:h-9 pointer-coarse:h-11"
        inputmode="decimal"
        autocomplete="off"
        :aria-label="`${label}: Anzahl`"
        :aria-describedby="error ? errorId : undefined"
        :invalid="!!error"
      />
      <select
        v-model.number="unitMinutes"
        class="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground max-md:h-11 max-md:text-base pointer-coarse:h-11"
        :aria-label="`${label}: Einheit`"
      >
        <option v-for="unit in WAIT_UNITS" :key="unit.minutes" :value="unit.minutes">
          {{ unit.label }}
        </option>
      </select>
      <Button
        type="submit"
        size="sm"
        variant="outline"
        class="pointer-coarse:h-11"
        :loading="update.isPending.value"
      >
        Übernehmen
      </Button>
    </form>

    <p v-if="error" :id="errorId" class="py-1 text-sm text-destructive" role="alert">{{ error }}</p>
  </div>
</template>
