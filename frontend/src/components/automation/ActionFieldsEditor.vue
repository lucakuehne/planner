<script setup lang="ts">
import type { ActionFields, ActionValue, AutomationEntityType } from '@planner/shared'
import {
  automationWritableFields,
  describeDateExpression,
  EVENT_STATUSES,
  expressionFieldsFor,
  isValidDateExpression,
} from '@planner/shared'
import { Plus, X } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { useStatusSet, useTags } from '@/api/queries'
import { EVENT_STATUS_LABELS, FIELD_LABELS, PRIORITY_LABELS } from '@/composables/useFormat'
import { offeredFields } from '@/lib/features'

/**
 * Die Felder, die eine Aktion setzt — je Feld ein Wert oder ein Ausdruck.
 *
 * Datumsfelder nehmen einen **Ausdruck** (`today + 6w`, `trigger_date - 3d
 * @14:00`), alles andere einen festen Wert. Bewusst getrennt: ein Titel
 * „+6w Nachfassen" soll ein Titel bleiben und nicht still zu einem Datum
 * werden.
 */
const props = defineProps<{ modelValue: ActionFields; target: AutomationEntityType }>()
const emit = defineEmits<{ 'update:modelValue': [ActionFields] }>()

const statusSet = useStatusSet()
const tags = useTags()

const writable = computed(() => automationWritableFields(props.target))
const dateFields = computed(() => expressionFieldsFor(props.target))
const used = computed(() => Object.keys(props.modelValue))
const available = computed(() =>
  offeredFields(writable.value, (field) => field).filter((field) => !used.value.includes(field)),
)
const adding = ref('')

const NUMBER_FIELDS = new Set([
  'estimatedDurationMinutes',
  'reminderOffsetMinutes',
  'travelBeforeMinutes',
  'travelAfterMinutes',
])
const BOOLEAN_FIELDS = new Set(['isAllDay', 'blocksCapacity'])

function label(field: string): string {
  return FIELD_LABELS[field] ?? field
}

function initial(field: string): ActionValue {
  if (dateFields.value.includes(field)) return { kind: 'EXPRESSION', expression: 'today + 1w' }
  if (NUMBER_FIELDS.has(field)) return { kind: 'LITERAL', value: 30 }
  if (BOOLEAN_FIELDS.has(field)) return { kind: 'LITERAL', value: true }
  if (field === 'priority') return { kind: 'LITERAL', value: 'HIGH' }
  if (field === 'status') return { kind: 'LITERAL', value: 'PLANNED' }
  if (field === 'tagIds') return { kind: 'LITERAL', value: [] }
  if (field === 'statusId') {
    const first = statusSet.data.value?.statuses[0]?.id ?? ''
    return { kind: 'LITERAL', value: first }
  }
  return { kind: 'LITERAL', value: '' }
}

function set(field: string, value: ActionValue): void {
  emit('update:modelValue', { ...props.modelValue, [field]: value })
}

function remove(field: string): void {
  const next = { ...props.modelValue }
  delete next[field]
  emit('update:modelValue', next)
}

function add(): void {
  if (!adding.value) return
  set(adding.value, initial(adding.value))
  adding.value = ''
}

function literal(field: string): unknown {
  const value = props.modelValue[field]
  return value?.kind === 'LITERAL' ? value.value : null
}

function expression(field: string): string {
  const value = props.modelValue[field]
  return value?.kind === 'EXPRESSION' ? value.expression : ''
}

function toggleTag(field: string, tagId: string): void {
  const current = (literal(field) as string[] | null) ?? []
  const next = current.includes(tagId) ? current.filter((id) => id !== tagId) : [...current, tagId]
  set(field, { kind: 'LITERAL', value: next })
}

const inputClass = 'h-9 rounded-md border border-input bg-background px-2 text-sm'
</script>

<template>
  <div class="space-y-2">
    <div
      v-for="field in used"
      :key="field"
      class="flex flex-wrap items-start gap-2"
      data-testid="action-field"
    >
      <span class="w-40 shrink-0 pt-2 text-sm text-muted-foreground">{{ label(field) }}</span>

      <!-- Datum: Ausdruck -->
      <div v-if="dateFields.includes(field)" class="min-w-0 flex-1 space-y-1">
        <input
          type="text"
          :value="expression(field)"
          :class="[inputClass, 'w-full font-mono']"
          :aria-invalid="!isValidDateExpression(expression(field)) || undefined"
          placeholder="z.B. today + 6w @14:00"
          :aria-label="label(field)"
          @input="
            set(field, {
              kind: 'EXPRESSION',
              expression: ($event.target as HTMLInputElement).value,
            })
          "
        />
        <p
          class="text-xs"
          :class="
            isValidDateExpression(expression(field)) ? 'text-muted-foreground' : 'text-destructive'
          "
        >
          {{
            isValidDateExpression(expression(field))
              ? describeDateExpression(expression(field))
              : 'Unverständlich — erlaubt sind today, now, trigger_date, ± Zahl mit d/w/m/y und @HH:MM.'
          }}
        </p>
      </div>

      <select
        v-else-if="field === 'priority'"
        :value="literal(field)"
        :class="inputClass"
        :aria-label="label(field)"
        @change="set(field, { kind: 'LITERAL', value: ($event.target as HTMLSelectElement).value })"
      >
        <option v-for="(text, value) in PRIORITY_LABELS" :key="value" :value="value">
          {{ text }}
        </option>
      </select>

      <select
        v-else-if="field === 'status'"
        :value="literal(field)"
        :class="inputClass"
        :aria-label="label(field)"
        @change="set(field, { kind: 'LITERAL', value: ($event.target as HTMLSelectElement).value })"
      >
        <option v-for="value in EVENT_STATUSES" :key="value" :value="value">
          {{ EVENT_STATUS_LABELS[value] }}
        </option>
      </select>

      <select
        v-else-if="field === 'statusId'"
        :value="literal(field)"
        :class="inputClass"
        :aria-label="label(field)"
        @change="set(field, { kind: 'LITERAL', value: ($event.target as HTMLSelectElement).value })"
      >
        <option
          v-for="status in statusSet.data.value?.statuses ?? []"
          :key="status.id"
          :value="status.id"
        >
          {{ status.name }}
        </option>
      </select>

      <input
        v-else-if="NUMBER_FIELDS.has(field)"
        type="number"
        min="0"
        :value="literal(field) ?? 0"
        :class="[inputClass, 'w-28']"
        :aria-label="label(field)"
        @input="
          set(field, {
            kind: 'LITERAL',
            value: Number(($event.target as HTMLInputElement).value || 0),
          })
        "
      />

      <label v-else-if="BOOLEAN_FIELDS.has(field)" class="flex items-center gap-2 pt-2 text-sm">
        <input
          type="checkbox"
          :checked="literal(field) === true"
          class="size-4"
          @change="
            set(field, { kind: 'LITERAL', value: ($event.target as HTMLInputElement).checked })
          "
        />
        ja
      </label>

      <div v-else-if="field === 'tagIds'" class="flex flex-1 flex-wrap gap-1 pt-1.5">
        <button
          v-for="tag in tags.data.value ?? []"
          :key="tag.id"
          type="button"
          class="rounded-full border px-2 py-0.5 text-xs"
          :class="
            ((literal(field) as string[] | null) ?? []).includes(tag.id)
              ? 'border-foreground bg-foreground text-background'
              : 'text-muted-foreground hover:bg-accent'
          "
          @click="toggleTag(field, tag.id)"
        >
          {{ tag.name }}
        </button>
        <span v-if="!(tags.data.value ?? []).length" class="text-xs text-muted-foreground">
          Noch keine Tags angelegt.
        </span>
      </div>

      <textarea
        v-else-if="field === 'descriptionMd'"
        :value="(literal(field) as string | null) ?? ''"
        rows="2"
        class="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-1.5 text-sm"
        :aria-label="label(field)"
        @input="
          set(field, { kind: 'LITERAL', value: ($event.target as HTMLTextAreaElement).value })
        "
      />

      <input
        v-else
        type="text"
        :value="(literal(field) as string | null) ?? ''"
        :class="[inputClass, 'min-w-0 flex-1']"
        :aria-label="label(field)"
        @input="set(field, { kind: 'LITERAL', value: ($event.target as HTMLInputElement).value })"
      />

      <button
        type="button"
        class="pt-2 text-muted-foreground hover:text-destructive"
        :aria-label="`${label(field)} entfernen`"
        @click="remove(field)"
      >
        <X class="size-4" aria-hidden="true" />
      </button>
    </div>

    <div v-if="available.length" class="flex items-center gap-2">
      <select v-model="adding" :class="inputClass" aria-label="Feld hinzufügen">
        <option value="">Feld setzen …</option>
        <option v-for="field in available" :key="field" :value="field">{{ label(field) }}</option>
      </select>
      <button
        type="button"
        class="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground disabled:opacity-40"
        :disabled="!adding"
        @click="add"
      >
        <Plus class="size-4" aria-hidden="true" /> hinzufügen
      </button>
    </div>
  </div>
</template>
