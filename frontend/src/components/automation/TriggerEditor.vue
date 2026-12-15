<script setup lang="ts">
import type { AutomationEntityType, AutomationTrigger, TriggerConfig } from '@planner/shared'
import {
  changeableFieldsFor,
  conditionFieldsFor,
  EVENT_STATUSES,
  fieldLabel,
  isTimeTrigger,
  STATUS_CATEGORIES,
  TRIGGER_LABELS,
  triggersFor,
  wallTimeDstNote,
} from '@planner/shared'
import { computed, ref, watch } from 'vue'
import { useStatusSet } from '@/api/queries'
import { EVENT_STATUS_LABELS, STATUS_CATEGORY_LABELS } from '@/composables/useFormat'
import { offeredFields } from '@/lib/features'

/**
 * Wann die Regel prüft: der Auslöser und seine Angaben.
 *
 * Zustandslisten kennen „beliebig" (`null`) — aber keine leere Liste: sie
 * hiesse „aus keinem Zustand" und damit „nie", eine Regel, die sich anlegen
 * lässt und nie auslöst.
 */
const props = defineProps<{ modelValue: TriggerConfig; entityType: AutomationEntityType }>()
const emit = defineEmits<{ 'update:modelValue': [TriggerConfig] }>()

const statusSet = useStatusSet()
const triggers = computed(() => triggersFor(props.entityType))
const fields = computed(() => conditionFieldsFor(props.entityType))
const dateFields = computed(() => fields.value.filter((field) => field.type === 'date'))
/**
 * Die Richtung bei „Datum erreicht" — ein eigener Zustand.
 *
 * Aus dem Vorzeichen allein liesse sie sich bei 0 Tagen nicht halten: „nach"
 * wählen, dann 3 tippen, ergäbe „3 Tage vor". Übernommen wird das Vorzeichen,
 * sobald es eines gibt.
 */
const direction = ref<1 | -1>(-1)
watch(
  () => (props.modelValue.type === 'DATE_REACHED' ? props.modelValue.offsetDays : 0),
  (offset) => {
    if (offset !== 0) direction.value = offset > 0 ? 1 : -1
  },
  { immediate: true },
)

function setDays(raw: string): void {
  patch({ offsetDays: direction.value * Math.abs(Number(raw || 0)) })
}

function setDirection(value: string): void {
  direction.value = value === 'nach' ? 1 : -1
  const config = props.modelValue
  if (config.type === 'DATE_REACHED') {
    patch({ offsetDays: direction.value * Math.abs(config.offsetDays) })
  }
}

// „Feld ändert sich" nur für Felder, deren Änderung auch gemeldet wird.
const changeableFields = computed(() =>
  offeredFields(
    changeableFieldsFor(props.entityType),
    (field) => field.key,
    props.modelValue.type === 'FIELD_CHANGED' ? props.modelValue.fields : [],
  ),
)
/**
 * Felder der Regel, die es nicht mehr gibt (etwa die frühere Priorität in
 * einer ausgeschalteten Regel): mit Beschriftung zeigen, damit man sie
 * herausnehmen kann, statt dass sie unsichtbar mitlaufen.
 */
const retiredFields = computed(() =>
  props.modelValue.type === 'FIELD_CHANGED'
    ? props.modelValue.fields.filter((key) => !changeableFields.value.some((f) => f.key === key))
    : [],
)

function defaults(type: AutomationTrigger): TriggerConfig {
  switch (type) {
    case 'STATUS_CHANGED':
      return { type, match: 'CATEGORY', from: null, to: ['DONE'] }
    case 'EVENT_STATUS_CHANGED':
      return { type, from: null, to: ['COMPLETED'] }
    case 'FIELD_CHANGED':
      return { type, fields: [changeableFields.value[0]!.key] }
    case 'DATE_REACHED':
      return {
        type,
        anchorField: dateFields.value[0]?.key ?? 'latestEndAt',
        offsetDays: 0,
        atLocalTime: '08:00',
      }
    case 'BEFORE_DEADLINE':
      return { type, days: 1, atLocalTime: '08:00' }
    case 'EVENT_ENDED':
      return { type, graceMinutes: 0 }
    case 'TASK_COMPLETED':
    case 'ENTITY_CREATED':
      return { type }
  }
}

/** Die Werte einer Zustandsliste — Kategorien, Status oder Terminstatus. */
const stateChoices = computed<Array<{ value: string; label: string }>>(() => {
  const config = props.modelValue
  if (config.type === 'EVENT_STATUS_CHANGED') {
    return EVENT_STATUSES.map((value) => ({ value, label: EVENT_STATUS_LABELS[value] ?? value }))
  }
  if (config.type === 'STATUS_CHANGED' && config.match === 'CATEGORY') {
    return STATUS_CATEGORIES.map((value) => ({
      value,
      label: STATUS_CATEGORY_LABELS[value] ?? value,
    }))
  }
  return (statusSet.data.value?.statuses ?? []).map((status) => ({
    value: status.id,
    label: status.name,
  }))
})

function setList(key: 'from' | 'to', value: string): void {
  const config = props.modelValue
  if (config.type !== 'STATUS_CHANGED' && config.type !== 'EVENT_STATUS_CHANGED') return
  const current = config[key] ?? []
  const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value]
  emit('update:modelValue', { ...config, [key]: next.length > 0 ? next : null } as TriggerConfig)
}

function setAny(key: 'from' | 'to'): void {
  emit('update:modelValue', { ...props.modelValue, [key]: null } as TriggerConfig)
}

function toggleField(key: string): void {
  const config = props.modelValue
  if (config.type !== 'FIELD_CHANGED') return
  const next = config.fields.includes(key)
    ? config.fields.filter((field) => field !== key)
    : [...config.fields, key]
  if (next.length > 0) emit('update:modelValue', { ...config, fields: next })
}

function patch(values: Record<string, unknown>): void {
  emit('update:modelValue', { ...props.modelValue, ...values } as TriggerConfig)
}

/**
 * Hinweise zu Zeitauslösern — sichtbar, bevor jemand speichert.
 *
 * Die Zeitumstellung: eine Uhrzeit zwischen 02:00 und 03:00 gibt es im
 * Frühling einmal nicht und im Herbst zweimal. Die Regel feuert trotzdem
 * genau einmal; wann, soll niemand erst im Protokoll herausfinden.
 *
 * Serien: eine unveränderte Serieninstanz hat keine eigene Zeile und löst
 * deshalb keine Zeitregel aus. Eine bekannte Lücke — hier steht sie.
 */
const timeHints = computed<string[]>(() => {
  const config = props.modelValue
  const hints: string[] = []
  if (
    (config.type === 'DATE_REACHED' || config.type === 'BEFORE_DEADLINE') &&
    /^\d{2}:\d{2}$/.test(config.atLocalTime)
  ) {
    const note = wallTimeDstNote(config.atLocalTime, new Date())
    if (note.gap) {
      hints.push(
        `${config.atLocalTime} gibt es am Tag der Umstellung auf Sommerzeit nicht — an diesem Tag löst die Regel eine Stunde später aus.`,
      )
    }
    if (note.overlap) {
      hints.push(
        `${config.atLocalTime} gibt es am Tag der Umstellung auf Winterzeit zweimal — die Regel löst beim ersten Mal aus, nicht doppelt.`,
      )
    }
  }
  if (props.entityType === 'EVENT' && isTimeTrigger(config.type)) {
    hints.push(
      'Termine einer Serie lösen zeitgesteuerte Regeln erst aus, wenn sie einzeln verändert wurden — unveränderte Serientermine werden übersprungen.',
    )
  }
  if (isTimeTrigger(config.type)) {
    hints.push(
      'Geprüft wird jede Minute. Nach einem Ausfall wird nachgeholt, was höchstens 24 Stunden zurückliegt; eine neu angelegte Regel löst nicht rückwirkend aus.',
    )
  }
  return hints
})

const selectClass = 'h-9 rounded-md border border-input bg-background px-2 text-sm'
const chip = (active: boolean) =>
  active
    ? 'rounded-full border border-foreground bg-foreground px-2 py-0.5 text-xs text-background'
    : 'rounded-full border px-2 py-0.5 text-xs text-muted-foreground hover:bg-accent'
</script>

<template>
  <div class="space-y-3">
    <select
      :value="modelValue.type"
      :class="selectClass"
      aria-label="Auslöser"
      @change="
        emit(
          'update:modelValue',
          defaults(($event.target as HTMLSelectElement).value as AutomationTrigger),
        )
      "
    >
      <option v-for="trigger in triggers" :key="trigger" :value="trigger">
        {{ TRIGGER_LABELS[trigger] }}{{ isTimeTrigger(trigger) ? ' (zeitgesteuert)' : '' }}
      </option>
    </select>

    <!-- Statuswechsel -->
    <template
      v-if="modelValue.type === 'STATUS_CHANGED' || modelValue.type === 'EVENT_STATUS_CHANGED'"
    >
      <label v-if="modelValue.type === 'STATUS_CHANGED'" class="flex items-center gap-2 text-sm">
        Vergleichen nach
        <select
          :value="modelValue.match"
          :class="selectClass"
          @change="
            patch({ match: ($event.target as HTMLSelectElement).value, from: null, to: null })
          "
        >
          <option value="CATEGORY">Kategorie (in jedem Status-Set)</option>
          <option value="STATUS">konkretem Status</option>
        </select>
      </label>
      <div v-for="key in ['from', 'to'] as const" :key="key" class="space-y-1">
        <p class="text-xs text-muted-foreground">{{ key === 'from' ? 'von' : 'zu' }}</p>
        <div class="flex flex-wrap gap-1">
          <button type="button" :class="chip(modelValue[key] === null)" @click="setAny(key)">
            beliebig
          </button>
          <button
            v-for="choice in stateChoices"
            :key="choice.value"
            type="button"
            :class="chip((modelValue[key] ?? []).includes(choice.value))"
            @click="setList(key, choice.value)"
          >
            {{ choice.label }}
          </button>
        </div>
      </div>
    </template>

    <!-- Feldänderung -->
    <div v-else-if="modelValue.type === 'FIELD_CHANGED'" class="flex flex-wrap gap-1">
      <button
        v-for="field in changeableFields"
        :key="field.key"
        type="button"
        :class="chip(modelValue.fields.includes(field.key))"
        @click="toggleField(field.key)"
      >
        {{ field.label }}
      </button>
      <button
        v-for="key in retiredFields"
        :key="key"
        type="button"
        class="rounded-full border border-destructive/50 px-2 py-0.5 text-xs text-destructive line-through hover:bg-accent"
        :title="`${fieldLabel(key, entityType)} herausnehmen`"
        :aria-label="`${fieldLabel(key, entityType)} herausnehmen`"
        @click="toggleField(key)"
      >
        {{ fieldLabel(key, entityType) }} <span aria-hidden="true">×</span>
      </button>
    </div>

    <!-- Datum erreicht -->
    <div
      v-else-if="modelValue.type === 'DATE_REACHED'"
      class="flex flex-wrap items-center gap-2 text-sm"
    >
      <input
        type="number"
        min="0"
        max="365"
        :value="Math.abs(modelValue.offsetDays)"
        :class="[selectClass, 'w-20']"
        aria-label="Tage"
        @input="setDays(($event.target as HTMLInputElement).value)"
      />
      Tage
      <select
        :value="direction === 1 ? 'nach' : 'vor'"
        :class="selectClass"
        aria-label="vor oder nach"
        @change="setDirection(($event.target as HTMLSelectElement).value)"
      >
        <option value="vor">vor</option>
        <option value="nach">nach</option>
      </select>
      <select
        :value="modelValue.anchorField"
        :class="selectClass"
        aria-label="Datumsfeld"
        @change="patch({ anchorField: ($event.target as HTMLSelectElement).value })"
      >
        <option v-for="field in dateFields" :key="field.key" :value="field.key">
          {{ field.label }}
        </option>
      </select>
      um
      <input
        type="time"
        :value="modelValue.atLocalTime"
        :class="selectClass"
        aria-label="Uhrzeit"
        @input="patch({ atLocalTime: ($event.target as HTMLInputElement).value })"
      />
    </div>

    <!-- Vor der Deadline -->
    <div
      v-else-if="modelValue.type === 'BEFORE_DEADLINE'"
      class="flex flex-wrap items-center gap-2 text-sm"
    >
      <input
        type="number"
        min="0"
        max="365"
        :value="modelValue.days"
        :class="[selectClass, 'w-20']"
        aria-label="Tage"
        @input="patch({ days: Number(($event.target as HTMLInputElement).value || 0) })"
      />
      Tage vor der Deadline, um
      <input
        type="time"
        :value="modelValue.atLocalTime"
        :class="selectClass"
        aria-label="Uhrzeit"
        @input="patch({ atLocalTime: ($event.target as HTMLInputElement).value })"
      />
    </div>

    <!-- Termin vorbei -->
    <div
      v-else-if="modelValue.type === 'EVENT_ENDED'"
      class="flex flex-wrap items-center gap-2 text-sm"
    >
      <input
        type="number"
        min="0"
        max="1440"
        :value="modelValue.graceMinutes"
        :class="[selectClass, 'w-24']"
        aria-label="Minuten"
        @input="patch({ graceMinutes: Number(($event.target as HTMLInputElement).value || 0) })"
      />
      Minuten nach dem Ende
    </div>

    <ul
      v-if="timeHints.length"
      class="space-y-1 text-xs text-muted-foreground"
      data-testid="time-hints"
    >
      <li v-for="hint in timeHints" :key="hint">{{ hint }}</li>
    </ul>
  </div>
</template>
