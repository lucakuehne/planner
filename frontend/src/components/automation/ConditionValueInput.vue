<script setup lang="ts">
import type { AutomationEntityType, ConditionLeaf, ConditionValue } from '@planner/shared'
import {
  DAY_COUNT_OPERATORS,
  findConditionField,
  LIST_OPERATORS,
  VALUELESS_OPERATORS,
} from '@planner/shared'
import { computed, ref, watch } from 'vue'
import { useStatusSet, useTags } from '@/api/queries'
import { optionLabel } from '@/composables/useRuleLabels'

/**
 * Die Werteingabe einer Bedingung — passend zu Feld und Operator.
 *
 * Relative Datumsoperatoren („in weniger als … Tagen") zeigen ein
 * **Tagesfeld**, kein Datum: gespeichert wird eine Anzahl, weil die Regel
 * morgen etwas anderes meinen muss als heute.
 */
const props = defineProps<{ entityType: AutomationEntityType; leaf: ConditionLeaf }>()
const emit = defineEmits<{ 'update:value': [ConditionValue] }>()

const tags = useTags()
const statusSet = useStatusSet()

const field = computed(() => findConditionField(props.entityType, props.leaf.field))

/**
 * Der Rohtext des Kommafelds.
 *
 * Aus dem Wert zurückgeschrieben, verschwände das eben getippte Komma sofort
 * (aus „a," wird die Liste [a], und die zeigt „a"); ein zweiter Wert liesse
 * sich nicht eintippen. Neu gesetzt wird der Text nur, wenn sich die Liste
 * von aussen ändert.
 */
const listText = ref('')
watch(
  () => (Array.isArray(props.leaf.value) ? props.leaf.value.join(', ') : ''),
  (text) => {
    if (parseList(listText.value).join(', ') !== text) listText.value = text
  },
  { immediate: true },
)

function parseList(text: string): string[] {
  return text
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function onListInput(text: string): void {
  listText.value = text
  emit('update:value', parseList(text))
}
const valueless = computed(() => VALUELESS_OPERATORS.includes(props.leaf.operator))
const isList = computed(() => LIST_OPERATORS.includes(props.leaf.operator))
const isDayCount = computed(() => DAY_COUNT_OPERATORS.includes(props.leaf.operator))

/** Auswahlmöglichkeiten für Aufzählungen und bekannte Ids. */
const choices = computed<Array<{ value: string; label: string }> | null>(() => {
  const current = field.value
  if (!current) return null
  if (current.type === 'enum') {
    return (current.options ?? []).map((value) => ({
      value,
      label: optionLabel(current.key, value),
    }))
  }
  if (current.key === 'statusId') {
    return (statusSet.data.value?.statuses ?? []).map((status) => ({
      value: status.id,
      label: status.name,
    }))
  }
  if (current.key === 'tagIds') {
    return (tags.data.value ?? []).map((tag) => ({ value: tag.id, label: tag.name }))
  }
  return null
})

const selected = computed(() => (Array.isArray(props.leaf.value) ? props.leaf.value : []))

function toggle(value: string): void {
  const next = selected.value.includes(value)
    ? selected.value.filter((entry) => entry !== value)
    : [...selected.value, value]
  emit('update:value', next)
}

function onText(event: Event): void {
  emit('update:value', (event.target as HTMLInputElement).value)
}

function onNumber(event: Event): void {
  const raw = (event.target as HTMLInputElement).value
  emit('update:value', raw === '' ? 0 : Number(raw))
}

const inputClass = 'h-9 rounded-md border border-input bg-background px-2 text-sm'
</script>

<template>
  <span v-if="valueless" class="sr-only">ohne Wert</span>

  <label v-else-if="isDayCount" class="flex items-center gap-1.5 text-sm">
    <input
      type="number"
      min="0"
      :value="leaf.value ?? 0"
      :class="[inputClass, 'w-20']"
      aria-label="Anzahl Tage"
      @input="onNumber"
    />
    Tagen
  </label>

  <!-- Listen: Mehrfachauswahl, wo die Werte bekannt sind -->
  <div v-else-if="isList && choices" class="flex max-w-md flex-wrap gap-1">
    <button
      v-for="choice in choices"
      :key="choice.value"
      type="button"
      class="rounded-full border px-2 py-0.5 text-xs"
      :class="
        selected.includes(choice.value)
          ? 'border-foreground bg-foreground text-background'
          : 'text-muted-foreground hover:bg-accent'
      "
      :aria-pressed="selected.includes(choice.value)"
      @click="toggle(choice.value)"
    >
      {{ choice.label }}
    </button>
    <span v-if="choices.length === 0" class="text-xs text-muted-foreground">Keine Einträge.</span>
  </div>

  <input
    v-else-if="isList"
    type="text"
    :value="listText"
    :class="[inputClass, 'w-56']"
    placeholder="Werte, durch Komma getrennt"
    aria-label="Werte"
    @input="onListInput(($event.target as HTMLInputElement).value)"
  />

  <select
    v-else-if="choices"
    :value="leaf.value ?? ''"
    :class="[inputClass, 'max-w-56']"
    aria-label="Wert"
    @change="emit('update:value', ($event.target as HTMLSelectElement).value)"
  >
    <option v-for="choice in choices" :key="choice.value" :value="choice.value">
      {{ choice.label }}
    </option>
  </select>

  <select
    v-else-if="field?.type === 'boolean'"
    :value="String(leaf.value)"
    :class="inputClass"
    aria-label="Wert"
    @change="emit('update:value', ($event.target as HTMLSelectElement).value === 'true')"
  >
    <option value="true">ja</option>
    <option value="false">nein</option>
  </select>

  <input
    v-else-if="field?.type === 'number'"
    type="number"
    :value="leaf.value ?? 0"
    :class="[inputClass, 'w-24']"
    aria-label="Wert"
    @input="onNumber"
  />

  <input
    v-else-if="field?.type === 'date'"
    type="date"
    :value="typeof leaf.value === 'string' ? leaf.value.slice(0, 10) : ''"
    :class="inputClass"
    aria-label="Datum"
    @input="onText"
  />

  <input
    v-else
    type="text"
    :value="leaf.value ?? ''"
    :class="[inputClass, 'w-56']"
    aria-label="Wert"
    @input="onText"
  />
</template>
