<script setup lang="ts">
import type { RulePreviewDto, RulePreviewRequest } from '@planner/shared'
import { onUnmounted, ref, watch } from 'vue'
import { previewRule } from '@/api/queries'

/**
 * „Diese Regel trifft aktuell auf 7 Aufgaben zu."
 *
 * Dieselbe Auswertung wie beim echten Lauf — nur gegen den heutigen Stand.
 * Entprellt: der Baum ändert sich beim Tippen mit jedem Zeichen, gefragt wird
 * erst, wenn für einen Moment Ruhe ist.
 */
const props = defineProps<{ request: RulePreviewRequest | null }>()

const result = ref<RulePreviewDto | null>(null)
const loading = ref(false)
const failed = ref(false)
let timer: ReturnType<typeof setTimeout> | null = null
let latest = 0

watch(
  () => JSON.stringify(props.request),
  () => {
    if (timer) clearTimeout(timer)
    const request = props.request
    if (!request) {
      result.value = null
      return
    }
    timer = setTimeout(async () => {
      const ticket = ++latest
      loading.value = true
      failed.value = false
      try {
        const answer = await previewRule(request)
        // Nur die Antwort auf die jüngste Frage zählt.
        if (ticket === latest) result.value = answer
      } catch {
        if (ticket === latest) failed.value = true
      } finally {
        if (ticket === latest) loading.value = false
      }
    }, 400)
  },
  { immediate: true },
)

onUnmounted(() => {
  if (timer) clearTimeout(timer)
})

const noun = (entityType: string, count: number) =>
  entityType === 'TASK'
    ? count === 1
      ? 'Aufgabe'
      : 'Aufgaben'
    : count === 1
      ? 'Termin'
      : 'Termine'
</script>

<template>
  <div
    class="space-y-2 rounded-md border bg-muted/30 p-3 text-sm"
    data-testid="rule-preview"
    aria-live="polite"
  >
    <p v-if="!request" class="text-muted-foreground">
      Vorschau erscheint, sobald die Regel vollständig ist.
    </p>
    <p v-else-if="failed" class="text-destructive">Die Vorschau ist gerade nicht verfügbar.</p>
    <template v-else-if="result">
      <p v-if="result.problems.length" class="text-destructive">
        {{ result.problems.map((problem) => problem.message).join(' ') }}
      </p>
      <p v-else>
        Trifft aktuell auf
        <strong data-testid="preview-count">{{ result.matchCount }}</strong>
        von {{ result.scannedCount }} {{ noun(request.entityType, result.scannedCount) }} zu.
        <span v-if="result.truncated" class="text-muted-foreground">
          (Nur die jüngsten {{ result.scannedCount }} geprüft.)
        </span>
      </p>
      <ul v-if="result.samples.length" class="space-y-0.5 text-xs text-muted-foreground">
        <li v-for="sample in result.samples" :key="sample.id">
          {{ sample.title }}
        </li>
      </ul>
      <p v-if="result.scopeNote" class="text-xs text-muted-foreground">{{ result.scopeNote }}</p>
    </template>
    <p v-else-if="loading" class="text-muted-foreground">Prüfe …</p>
  </div>
</template>
