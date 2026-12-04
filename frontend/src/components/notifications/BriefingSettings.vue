<script setup lang="ts">
import { ref } from 'vue'
import { ApiError } from '@/api/client'
import { useSettings, useUpdateSettings } from '@/api/queries'
import Alert from '@/components/ui/Alert.vue'

/**
 * Das Morgen-Briefing ein- und ausschalten, samt Stunde.
 *
 * Gespeichert wird bei jeder Änderung sofort — ein eigener Speichern-Knopf für
 * einen Schalter und eine Auswahl wäre ein Schritt, den man vergisst.
 */
const settings = useSettings()
const update = useUpdateSettings()
const error = ref('')

async function save(patch: { briefingEnabled?: boolean; briefingHour?: number }): Promise<void> {
  error.value = ''
  try {
    await update.mutateAsync(patch)
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
  }
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour)
</script>

<template>
  <div v-if="settings.data.value" class="space-y-3" data-testid="briefing-settings">
    <Alert v-if="error" variant="destructive">{{ error }}</Alert>
    <label class="flex items-start gap-3 text-sm">
      <input
        type="checkbox"
        class="mt-0.5 size-5"
        :checked="settings.data.value.briefingEnabled"
        @change="save({ briefingEnabled: ($event.target as HTMLInputElement).checked })"
      />
      <span>
        Morgen-Briefing
        <span class="block text-xs text-muted-foreground">
          Einmal am Tag: heutige Termine, was fällig und was überfällig ist, und wie voll der Tag
          ist — im Benachrichtigungszentrum.
        </span>
      </span>
    </label>
    <label
      v-if="settings.data.value.briefingEnabled"
      class="flex flex-wrap items-center gap-2 pl-8 text-sm"
    >
      Ab
      <select
        class="h-10 rounded-md border border-input bg-background px-2 text-sm"
        :value="settings.data.value.briefingHour"
        aria-label="Stunde des Briefings"
        @change="save({ briefingHour: Number(($event.target as HTMLSelectElement).value) })"
      >
        <option v-for="hour in HOURS" :key="hour" :value="hour">
          {{ String(hour).padStart(2, '0') }}:00
        </option>
      </select>
      Uhr
      <span class="basis-full text-xs text-muted-foreground">
        War die Anwendung zu dieser Zeit nicht erreichbar, kommt es bis zu sechs Stunden später
        nach.
      </span>
    </label>
  </div>
</template>
