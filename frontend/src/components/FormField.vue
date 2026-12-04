<script setup lang="ts">
import Label from '@/components/ui/Label.vue'

defineProps<{ id: string; label: string; error?: string; hint?: string }>()
</script>

<template>
  <div class="space-y-2">
    <Label :for="id">{{ label }}</Label>
    <slot />
    <p v-if="error" :id="`${id}-fehler`" class="text-sm text-destructive">{{ error }}</p>
    <p v-else-if="hint" class="text-sm text-muted-foreground">{{ hint }}</p>
  </div>
</template>
