<script setup lang="ts">
import type { AutomationRunDto } from '@planner/shared'
import { History } from 'lucide-vue-next'
import { computed, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { fetchRun, useRuns, type RunFilter } from '@/api/queries'
import AutomationTabs from '@/components/automation/AutomationTabs.vue'
import RunCard from '@/components/automation/RunCard.vue'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'

/**
 * Das Ausführungsprotokoll: was Regeln getan haben — und was nicht, und warum.
 *
 * Mit `?kaskade=` zeigt es eine ganze Kette (was eine einzige Änderung
 * ausgelöst hat), mit `?lauf=` wird der genannte Lauf aufgeklappt — so
 * führt der Verlauf eines Objekts direkt hierher.
 */
const route = useRoute()
const router = useRouter()

const STATUS_FILTERS: Array<{ value: AutomationRunDto['status'] | null; label: string }> = [
  { value: null, label: 'Alle' },
  { value: 'SUCCEEDED', label: 'Ausgeführt' },
  { value: 'FAILED', label: 'Fehlgeschlagen' },
  { value: 'BLOCKED', label: 'Gestoppt' },
  { value: 'SKIPPED', label: 'Übersprungen' },
]

const cascadeId = computed(() =>
  typeof route.query.kaskade === 'string' ? route.query.kaskade : undefined,
)
const status = computed(() =>
  typeof route.query.status === 'string'
    ? (route.query.status as AutomationRunDto['status'])
    : null,
)
const highlighted = computed(() =>
  typeof route.query.lauf === 'string' ? route.query.lauf : undefined,
)

// Vom Objektverlauf kommt nur der Lauf — gezeigt wird seine ganze Kette.
watch(
  highlighted,
  async (runId) => {
    if (!runId || cascadeId.value) return
    try {
      const run = await fetchRun(runId)
      await router.replace({ query: { ...route.query, kaskade: run.cascadeId } })
    } catch {
      // Ein unbekannter Lauf: dann eben die Gesamtliste.
    }
  },
  { immediate: true },
)

const filter = computed<RunFilter>(() => ({
  ...(cascadeId.value ? { cascadeId: cascadeId.value } : {}),
  ...(status.value ? { status: status.value } : {}),
}))
const runs = useRuns(filter)
const items = computed(() => (runs.data.value?.pages ?? []).flatMap((page) => page.items))

function setStatus(value: AutomationRunDto['status'] | null): void {
  const query = { ...route.query }
  if (value) query.status = value
  else delete query.status
  void router.replace({ query })
}
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:py-10">
    <div>
      <h1 class="text-2xl font-semibold tracking-tight">Automatisierung</h1>
      <p class="mt-1 text-sm text-muted-foreground">
        Was Regeln getan haben, was sie nicht getan haben — und warum. Jede Änderung einer Regel
        lässt sich hier zurücknehmen, ausser Hinweisen.
      </p>
    </div>

    <AutomationTabs />

    <div v-if="cascadeId" class="flex items-center gap-2 text-sm">
      <span class="text-muted-foreground"
        >Eine Kette: alles, was eine einzelne Änderung auslöste.</span
      >
      <RouterLink
        :to="{ name: 'automatisierung-protokoll' }"
        class="underline underline-offset-2 hover:text-foreground"
      >
        alle Läufe
      </RouterLink>
    </div>

    <div class="flex flex-wrap gap-1.5">
      <button
        v-for="option in STATUS_FILTERS"
        :key="option.label"
        type="button"
        class="rounded-full border px-3 py-1 text-xs"
        :class="
          status === option.value
            ? 'border-foreground bg-foreground text-background'
            : 'text-muted-foreground hover:bg-accent'
        "
        @click="setStatus(option.value)"
      >
        {{ option.label }}
      </button>
    </div>

    <div
      v-if="runs.isSuccess.value && items.length === 0"
      class="flex flex-col items-center gap-2 py-16 text-center text-muted-foreground"
    >
      <History class="size-8" aria-hidden="true" />
      <p class="text-sm">Noch keine Läufe.</p>
    </div>

    <Card v-else-if="items.length">
      <RunCard
        v-for="run in items"
        :key="run.id"
        :run="run"
        :initially-open="run.id === highlighted"
      />
    </Card>

    <div v-if="runs.hasNextPage.value" class="flex justify-center">
      <Button
        variant="outline"
        size="sm"
        :loading="runs.isFetchingNextPage.value"
        @click="runs.fetchNextPage()"
      >
        Ältere laden
      </Button>
    </div>
  </div>
</template>
