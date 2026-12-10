<script setup lang="ts">
import Label from '@/components/ui/Label.vue'

/*
 * `min-w-0` an der Wurzel: als Rasterzelle darf das Feld schmaler werden als
 * sein Inhalt. Sonst ragte ein Datumsfeld auf 375 px über seine Spalte ins
 * Nachbarfeld (`docs/spec-terminliste.md`, Abschnitt 3).
 */
defineProps<{ id: string; label: string; error?: string; hint?: string }>()
</script>

<template>
  <div class="min-w-0 space-y-2">
    <Label :for="id">{{ label }}</Label>
    <slot />
    <p v-if="error" :id="`${id}-fehler`" class="text-sm text-destructive">{{ error }}</p>
    <p v-else-if="hint" class="text-sm text-muted-foreground">{{ hint }}</p>
  </div>
</template>
