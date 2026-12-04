<script setup lang="ts">
import { cn } from '@/lib/utils'

defineProps<{
  id?: string
  type?: string
  placeholder?: string
  autocomplete?: string
  required?: boolean
  disabled?: boolean
  invalid?: boolean
  class?: string
}>()

/*
 * Der Wert ist immer Text — auch bei `type="number"`.
 *
 * Deshalb kein `v-model` am nativen Feld: Vue wandelt dort bei Zahlenfeldern
 * still in eine Zahl um, und die Aufrufer, die hier einen Text erwarten
 * (`.trim()` vor dem Speichern), stürzten beim ersten eingetippten Wert ab.
 */
const model = defineModel<string>({ default: '' })

function onInput(event: Event): void {
  model.value = (event.target as HTMLInputElement).value
}
</script>

<template>
  <input
    :id="id"
    :value="model"
    :type="type ?? 'text'"
    :placeholder="placeholder"
    :autocomplete="autocomplete"
    :required="required"
    :disabled="disabled"
    :aria-invalid="invalid || undefined"
    :class="
      cn(
        'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm',
        // Auf dem Telefon 44 px hoch und 16 px Schrift — kleiner zoomt iOS beim Tippen hinein.
        'max-md:h-11 max-md:text-base',
        'placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2',
        'focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
        invalid && 'border-destructive focus-visible:ring-destructive',
        $props.class,
      )
    "
    @input="onInput"
  />
</template>
