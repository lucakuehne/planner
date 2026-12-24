<script setup lang="ts">
import { ref } from 'vue'
import { ApiError } from '@/api/client'
import { useSettings, useUpdateSettings } from '@/api/queries'
import Alert from '@/components/ui/Alert.vue'

/** «Schritt bereit» ein- und ausschalten; gespeichert wird sofort, wie beim Briefing. */
const settings = useSettings()
const update = useUpdateSettings()
const error = ref('')

async function save(event: Event): Promise<void> {
  const box = event.target as HTMLInputElement
  error.value = ''
  try {
    await update.mutateAsync({ stepReadyEnabled: box.checked })
  } catch (caught) {
    box.checked = settings.data.value?.stepReadyEnabled ?? true
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
  }
}
</script>

<template>
  <div v-if="settings.data.value" class="space-y-3" data-testid="step-ready-settings">
    <Alert v-if="error" variant="destructive">{{ error }}</Alert>
    <label class="flex items-start gap-3 text-sm pointer-coarse:min-h-11">
      <input
        type="checkbox"
        class="mt-0.5 size-5"
        :checked="settings.data.value.stepReadyEnabled"
        @change="save"
      />
      <span>
        Schritt bereit
        <span class="block text-xs text-muted-foreground">
          Meldet in der App, wenn die Wartezeit vor einem Schritt vorbei ist.
        </span>
      </span>
    </label>
  </div>
</template>
