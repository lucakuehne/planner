<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { ApiError } from '@/api/client'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { useSelectKeyGuard } from '@/composables/useSelectKeyGuard'
import { parseWait, splitWait, WAIT_UNITS, waitOptions } from '@/lib/wait'

/**
 * Eine Wartezeit wählen: Schnellwahl oder «andere …» als Zahl mit Einheit. Eine
 * Auswahl wirkt sofort; wohin sie geht, weiss der Aufrufer (`save`): an die
 * Abhängigkeit einer Aufgabe (`WaitPicker`) oder in eine Karte des Diktats.
 */
const props = defineProps<{
  /** «Wartezeit nach «Waschen»»; wird immer so vorgelesen. */
  label: string
  minutes: number | null
  /** Nur «Wartezeit» zeigen, wo der Vorgänger schon danebensteht. */
  short?: boolean
  disabled?: boolean
  save: (minutes: number | null) => Promise<void>
}>()

const NONE = ''
const OTHER = 'andere'

const saving = ref(false)
const selectId = useId()
const errorId = useId()
const root = ref<HTMLElement | null>(null)
const select = ref<HTMLSelectElement | null>(null)
/** Sonst speicherte unter Windows jeder Druck auf ↓ einen Zwischenwert. */
const guard = useSelectKeyGuard()
const error = ref('')

/** Gespeichert, aber noch nicht neu geladen: So springt das Feld nicht kurz zurück. */
const saved = ref<{ minutes: number | null } | null>(null)
watch(
  () => props.minutes,
  () => (saved.value = null),
)
const current = computed(() => (saved.value ? saved.value.minutes : props.minutes))
const options = computed(() => waitOptions(current.value))

const customOpen = ref(false)
const amount = ref('')
const unitMinutes = ref(1)

const shown = computed(() => (customOpen.value ? OTHER : String(current.value ?? NONE)))

async function apply(minutes: number | null): Promise<void> {
  error.value = ''
  if (minutes !== current.value) {
    const previous = saved.value
    saved.value = { minutes }
    saving.value = true
    try {
      await props.save(minutes)
    } catch (caught) {
      saved.value = previous
      error.value =
        caught instanceof ApiError ? caught.message : 'Die Wartezeit wurde nicht gespeichert.'
      saving.value = false
      await restoreFocus()
      return
    }
    saving.value = false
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
  void apply(value === NONE ? null : Number(value))
}

function applyCustom(): void {
  const parsed = parseWait(amount.value, unitMinutes.value)
  if ('error' in parsed) error.value = parsed.error
  else void apply(parsed.minutes)
}

/**
 * Eine getippte Wartezeit übernehmen, wenn die Person anderswo weitermacht: In
 * der Prüfliste ginge sie mit «n übernehmen» sonst still verloren. `to` ist das
 * Ziel des Klicks; im Feld selbst geschieht nichts, ebenso ohne Eingabe.
 */
function settle(to: EventTarget | null): void {
  if (!customOpen.value || String(amount.value).trim() === '') return
  if (to instanceof Node && root.value?.contains(to)) return
  applyCustom()
}
defineExpose({ settle })
</script>

<template>
  <div
    ref="root"
    class="min-w-0 max-w-full text-xs text-muted-foreground"
    data-testid="wait-picker"
  >
    <div class="flex min-w-0 items-center gap-2">
      <label :for="selectId" class="min-w-0 truncate" :title="label">
        {{ short ? 'Wartezeit' : label }}
      </label>
      <select
        :id="selectId"
        ref="select"
        class="h-8 shrink-0 rounded-md border border-input bg-background px-2 text-xs text-foreground disabled:opacity-50 max-md:text-base pointer-coarse:h-11"
        :value="shown"
        :disabled="disabled || saving"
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
        :loading="saving"
      >
        Setzen
      </Button>
    </form>

    <p v-if="error" :id="errorId" class="py-1 text-sm text-destructive" role="alert">{{ error }}</p>
  </div>
</template>
