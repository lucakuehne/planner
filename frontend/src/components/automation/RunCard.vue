<script setup lang="ts">
import type { AutomationRunChangeDto, AutomationRunDto, UndoResultDto } from '@planner/shared'
import { TRIGGER_LABELS } from '@planner/shared'
import { ChevronRight, Undo2 } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { ApiError } from '@/api/client'
import { useUndoRun } from '@/api/queries'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import {
  FIELD_LABELS,
  formatChangeValue,
  formatDate,
  formatRelative,
  formatTime,
} from '@/composables/useFormat'

/**
 * Ein Lauf im Protokoll — zugeklappt eine Zeile, aufgeklappt alle Änderungen.
 *
 * Rückgängig fragt zurück, wenn es etwas zu sagen gibt: dass Folgeläufe
 * **nicht** mit zurückgenommen werden, und welche Felder seit der Regel von
 * Hand geändert wurden. Erst „trotzdem" überschreibt sie.
 */
const props = defineProps<{ run: AutomationRunDto; initiallyOpen?: boolean }>()

const undo = useUndoRun()
const open = ref(props.initiallyOpen ?? false)
const asking = ref(false)
const conflict = ref<UndoResultDto | null>(null)
const pendingChangeIds = ref<string[] | undefined>(undefined)
const outcome = ref('')
const error = ref('')

const STATUS: Record<AutomationRunDto['status'], { label: string; tone: string }> = {
  RUNNING: { label: 'läuft', tone: 'bg-muted text-muted-foreground' },
  SUCCEEDED: {
    label: 'ausgeführt',
    tone: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  },
  FAILED: { label: 'fehlgeschlagen', tone: 'bg-destructive/15 text-destructive' },
  SKIPPED: { label: 'übersprungen', tone: 'bg-muted text-muted-foreground' },
  BLOCKED: { label: 'gestoppt', tone: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
}

const status = computed(() => STATUS[props.run.status])

function describe(change: AutomationRunChangeDto): string {
  const title = change.entityTitle ? `„${change.entityTitle}"` : ''
  switch (change.op) {
    case 'UPDATE':
      return `${FIELD_LABELS[change.field ?? ''] ?? change.field}: ${formatChangeValue(change.before, change.field ?? undefined)} → ${formatChangeValue(change.after, change.field ?? undefined)}`
    case 'CREATE':
      return `Aufgabe angelegt ${title}`
    case 'COMMENT':
      return `Kommentar geschrieben ${title}`
    case 'NOTIFY':
      return `Hinweis: „${String((change.after as { message?: string } | null)?.message ?? '')}"`
    case 'OFFER':
      return `Termin vorgeschlagen ${title}`
  }
}

/** Erst fragen, wenn es Folgeläufe gibt — sonst gleich zurücknehmen. */
function start(changeIds?: string[]): void {
  error.value = ''
  outcome.value = ''
  conflict.value = null
  pendingChangeIds.value = changeIds
  if (props.run.childRunCount > 0 && !changeIds) {
    asking.value = true
    return
  }
  void perform(false)
}

async function perform(force: boolean): Promise<void> {
  asking.value = false
  error.value = ''
  try {
    const result = await undo.mutateAsync({
      id: props.run.id,
      ...(pendingChangeIds.value ? { changeIds: pendingChangeIds.value } : {}),
      force,
    })
    if (result.status === 'CONFLICT') {
      conflict.value = result
      return
    }
    conflict.value = null
    outcome.value = summarize(result)
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
  }
}

function summarize(result: UndoResultDto): string {
  if (result.status === 'NOTHING_TO_UNDO') return 'Hier gibt es nichts mehr zurückzunehmen.'
  const parts: string[] = []
  if (result.revertedFieldCount > 0) {
    parts.push(
      result.revertedFieldCount === 1
        ? 'ein Feld zurückgesetzt'
        : `${result.revertedFieldCount} Felder zurückgesetzt`,
    )
  }
  if (result.deletedEntityCount > 0) {
    parts.push(
      result.deletedEntityCount === 1
        ? 'ein Objekt in den Papierkorb gelegt'
        : `${result.deletedEntityCount} Objekte in den Papierkorb gelegt`,
    )
  }
  const text = parts.length > 0 ? `Zurückgenommen: ${parts.join(', ')}.` : 'Zurückgenommen.'
  const notes = result.notUndoable.map((entry) => entry.message)
  return [text, ...new Set(notes)].join(' ')
}
</script>

<template>
  <div class="border-b last:border-b-0" data-testid="run">
    <button
      type="button"
      class="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-accent/40"
      :aria-expanded="open"
      @click="open = !open"
    >
      <ChevronRight
        class="size-4 shrink-0 text-muted-foreground transition-transform"
        :class="open ? 'rotate-90' : ''"
        aria-hidden="true"
      />
      <div class="min-w-0 flex-1">
        <p class="truncate text-sm">
          <span class="font-medium">{{ run.ruleName }}</span>
          <span class="text-muted-foreground"> · {{ run.entityTitle ?? 'gelöschtes Objekt' }}</span>
        </p>
        <p class="truncate text-xs text-muted-foreground">
          {{ TRIGGER_LABELS[run.triggerType] }}
          <template v-if="run.actorDisplayName">
            · ausgelöst von {{ run.actorDisplayName }}</template
          >
          · {{ formatRelative(run.startedAt) }}
          <template v-if="run.fireSlot">
            · fällig {{ formatDate(run.fireSlot) }}, {{ formatTime(run.fireSlot) }}</template
          >
          <template v-if="run.depth > 0"> · Folgelauf (Stufe {{ run.depth }})</template>
        </p>
      </div>
      <span v-if="run.undoneAt" class="text-xs text-muted-foreground">zurückgenommen</span>
      <span class="shrink-0 rounded-full px-2 py-0.5 text-xs" :class="status.tone">
        {{ status.label }}
      </span>
    </button>

    <div v-if="open" class="space-y-3 px-4 pb-4 pl-11 text-sm">
      <p v-if="run.stopExplanation" class="text-muted-foreground">{{ run.stopExplanation }}.</p>
      <p v-if="run.missedCount" class="text-muted-foreground">
        Der Server war länger als einen Tag nicht erreichbar.
        {{
          run.missedCount === 1
            ? 'Eine Auslösung ist verfallen'
            : `${run.missedCount} Auslösungen sind verfallen`
        }}
        — die früheste an „{{ run.entityTitle ?? 'gelöschtem Objekt' }}". Nachgeholt wird nur, was
        höchstens 24 Stunden zurückliegt.
      </p>
      <Alert v-if="run.errorMessage" variant="destructive">{{ run.errorMessage }}</Alert>

      <ul v-if="run.changes.length" class="space-y-1">
        <li
          v-for="change in run.changes"
          :key="change.id"
          class="flex flex-wrap items-baseline gap-x-2"
          :class="change.undoState === 'UNDONE' ? 'text-muted-foreground line-through' : ''"
        >
          <span>{{ describe(change) }}</span>
          <button
            v-if="change.undoState === 'UNDOABLE' && run.changes.length > 1"
            type="button"
            class="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            @click="start([change.id])"
          >
            nur dies zurücknehmen
          </button>
          <span v-if="change.undoState === 'NOT_UNDOABLE'" class="text-xs text-muted-foreground">
            (nicht zurückholbar)
          </span>
        </li>
      </ul>
      <p v-else-if="run.status === 'SUCCEEDED'" class="text-muted-foreground">
        Keine Änderungen festgehalten.
      </p>

      <p v-if="run.childRunCount > 0" class="text-xs text-muted-foreground">
        Hat
        {{ run.childRunCount === 1 ? 'einen weiteren Lauf' : `${run.childRunCount} weitere Läufe` }}
        ausgelöst —
        <RouterLink
          :to="{ name: 'automatisierung-protokoll', query: { kaskade: run.cascadeId } }"
          class="underline underline-offset-2 hover:text-foreground"
        >
          ganze Kette zeigen
        </RouterLink>
      </p>

      <!-- Rückfrage vor dem Zurücknehmen -->
      <div v-if="asking" class="space-y-2 rounded-md border bg-muted/40 p-3">
        <p>
          Dieser Lauf hat
          {{
            run.childRunCount === 1 ? 'einen weiteren Lauf' : `${run.childRunCount} weitere Läufe`
          }}
          ausgelöst. Rückgängig gemacht wird nur dieser.
        </p>
        <div class="flex gap-2">
          <Button size="sm" :loading="undo.isPending.value" @click="perform(false)">
            Nur diesen zurücknehmen
          </Button>
          <Button size="sm" variant="ghost" @click="asking = false">Abbrechen</Button>
        </div>
      </div>

      <div
        v-if="conflict"
        class="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3"
      >
        <p>Seit der Regel wurde von Hand geändert:</p>
        <ul class="space-y-0.5 text-xs">
          <li v-for="entry in conflict.conflicts" :key="entry.changeId">
            {{ entry.entityTitle ?? '' }} — {{ FIELD_LABELS[entry.field] ?? entry.field }}: die
            Regel setzte {{ formatChangeValue(entry.expected, entry.field) }}, jetzt steht
            {{ formatChangeValue(entry.current, entry.field) }}
          </li>
        </ul>
        <div class="flex gap-2">
          <Button
            size="sm"
            variant="destructive"
            :loading="undo.isPending.value"
            @click="perform(true)"
          >
            Trotzdem zurücksetzen
          </Button>
          <Button size="sm" variant="ghost" @click="conflict = null">Abbrechen</Button>
        </div>
      </div>

      <Alert v-if="error" variant="destructive">{{ error }}</Alert>
      <p v-if="outcome" class="text-muted-foreground" role="status">{{ outcome }}</p>

      <div v-if="run.undoable && !asking && !conflict" class="flex">
        <Button size="sm" variant="outline" :loading="undo.isPending.value" @click="start()">
          <Undo2 class="size-4" aria-hidden="true" />
          Rückgängig
        </Button>
      </div>
    </div>
  </div>
</template>
