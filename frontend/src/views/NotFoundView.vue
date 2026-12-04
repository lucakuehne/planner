<script setup lang="ts">
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
</script>

<template>
  <main class="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 text-center">
    <p class="text-6xl font-semibold text-muted-foreground">404</p>
    <h1 class="text-xl font-semibold">Diese Seite gibt es nicht.</h1>
    <RouterLink to="/">
      <Button variant="outline">Zur Heute-Ansicht</Button>
    </RouterLink>
  </main>
</template>
