<script setup lang="ts">
import { Bell, X } from 'lucide-vue-next'
import { useNotices } from '@/composables/useNotices'

/**
 * Die kurzen Einblendungen — Erinnerungen, Briefing, Hinweise aus Regeln.
 * Unten rechts, stapelbar; auf dem Telefon oben, damit sie weder die
 * Bodenleiste noch den Plus-Knopf verdecken.
 */
const { notices, dismiss, runAction } = useNotices()
</script>

<template>
  <div
    class="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2 max-md:bottom-auto max-md:left-4 max-md:top-14 max-md:w-auto"
    aria-live="polite"
    data-notice-region
  >
    <div
      v-for="notice in notices"
      :key="notice.id"
      class="pointer-events-auto flex gap-3 rounded-lg border bg-card p-3 shadow-lg"
      role="status"
      data-testid="notice"
    >
      <Bell class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
      <div class="min-w-0 flex-1">
        <p class="text-xs text-muted-foreground">{{ notice.title }}</p>
        <p class="text-sm">{{ notice.body }}</p>
        <button
          v-if="notice.action"
          type="button"
          class="mt-1 text-sm font-medium text-primary hover:underline"
          data-testid="notice-action"
          @click="runAction(notice)"
        >
          {{ notice.action.label }}
        </button>
      </div>
      <button
        type="button"
        class="self-start text-muted-foreground hover:text-foreground"
        aria-label="Hinweis schliessen"
        @click="dismiss(notice.id)"
      >
        <X class="size-4" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>
