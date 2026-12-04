<script setup lang="ts">
import Card from '@/components/ui/Card.vue'

defineProps<{ title: string; subtitle?: string }>()
</script>

<template>
  <main class="flex min-h-dvh items-center justify-center px-4 py-10">
    <Card class="w-full max-w-md p-6 sm:p-8">
      <header class="mb-6 space-y-1.5">
        <h1 class="text-2xl font-semibold tracking-tight">{{ title }}</h1>
        <p v-if="subtitle" class="text-sm text-muted-foreground">{{ subtitle }}</p>
      </header>
      <slot />
    </Card>
  </main>
</template>
