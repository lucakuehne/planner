<script setup lang="ts">
import type { CompletenessField } from '@planner/shared'
import { X } from 'lucide-vue-next'
import { FIELD_LABELS } from '@/lib/completeness'

/**
 * Die graue Zeile im Formular eines bestehenden Eintrags
 * (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 2.3 und 7.1): «Fehlt noch:
 * Dauer · Ort» und «Nicht nötig: Frist ×». Das × nimmt das Ignorieren zurück
 * (gespeichert wird mit dem Formular). In Listen, Board und Kalender gibt es
 * keine Marke — die Anzeige bleibt an einer Stelle.
 */
defineProps<{
  missing: readonly CompletenessField[]
  notNeeded: readonly CompletenessField[]
}>()
const emit = defineEmits<{ restore: [CompletenessField] }>()
</script>

<template>
  <div
    v-if="missing.length > 0 || notNeeded.length > 0"
    class="space-y-1 text-xs text-muted-foreground"
    data-testid="completeness-line"
  >
    <p v-if="missing.length > 0">
      Fehlt noch: {{ missing.map((field) => FIELD_LABELS[field]).join(' · ') }}
    </p>
    <p v-if="notNeeded.length > 0" class="flex flex-wrap items-center gap-x-1 gap-y-1">
      <span>Nicht nötig:</span>
      <span
        v-for="field in notNeeded"
        :key="field"
        class="inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5"
      >
        {{ FIELD_LABELS[field] }}
        <button
          type="button"
          class="-mr-1 flex size-6 items-center justify-center rounded-full hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:-my-2.5 max-md:-mr-3 max-md:size-11"
          :aria-label="`${FIELD_LABELS[field]} wieder als fehlend zählen`"
          :title="`${FIELD_LABELS[field]} wieder als fehlend zählen`"
          @click="emit('restore', field)"
        >
          <X class="size-3" aria-hidden="true" />
        </button>
      </span>
    </p>
  </div>
</template>
