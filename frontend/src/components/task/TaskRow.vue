<script setup lang="ts">
import type { TaskDto } from '@planner/shared'
import { CalendarClock, ShoppingBasket } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { ApiError } from '@/api/client'
import { useCompleteTask, useReopenTask } from '@/api/queries'
import Alert from '@/components/ui/Alert.vue'
import TaskTags from '@/components/task/TaskTags.vue'
import { TAGS_ENABLED } from '@/lib/features'
import Button from '@/components/ui/Button.vue'
import { suggestedActualMinutes } from '@/composables/useCompletion'
import { completionFactsOf, useCompletionNotices } from '@/composables/useCompletionNotices'
import {
  formatDeadline,
  formatDuration,
  PRIORITY_CLASSES,
  PRIORITY_LABELS,
} from '@/composables/useFormat'

/**
 * Eine Aufgabe in einer Liste.
 *
 * Der Abhak-Knopf ist die häufigste Handlung, deshalb liegt er links und ist
 * gross genug für den Daumen. Zwei Rückfragen können dabei auftreten: offene
 * Unteraufgaben und eine Statussperre aus Abhängigkeiten — beide werden hier
 * beantwortet, nicht in einem eigenen Dialog.
 */
const props = defineProps<{ task: TaskDto }>()
const emit = defineEmits<{ edit: [TaskDto] }>()

const complete = useCompleteTask()
const reopen = useReopenTask()
const { announceCompletion } = useCompletionNotices()

const question = ref<
  null | { kind: 'subtasks'; count: number } | { kind: 'blocked'; message: string }
>(null)
const actualMinutes = ref('')
const askDuration = ref(false)

const isDone = computed(
  () => props.task.statusCategory === 'DONE' || props.task.statusCategory === 'CANCELLED',
)
const isBlocked = computed(() => props.task.blockedBy.some((b) => b.statusCategory !== 'DONE'))

async function toggle(): Promise<void> {
  if (isDone.value) {
    await reopen.mutateAsync(props.task.id)
    return
  }
  // Gefragt wird nur, wenn es etwas zu vergleichen gibt — die Regel dazu
  // steht in `useCompletion`.
  const suggestion = suggestedActualMinutes(props.task)
  if (suggestion !== null && !askDuration.value) {
    askDuration.value = true
    actualMinutes.value = String(suggestion)
    return
  }
  await send({})
}

/** Abbrechen heisst: nichts abschliessen und nichts merken. */
function cancel(): void {
  askDuration.value = false
  actualMinutes.value = ''
  question.value = null
}

async function send(extra: Record<string, unknown>): Promise<void> {
  // Der Stand vor dem Abhaken: danach zählt der Server die eben erledigten
  // Pakete nicht mehr, und der Hinweis spräche von null Paketen.
  const before = completionFactsOf(props.task)
  try {
    await complete.mutateAsync({
      id: props.task.id,
      ...(actualMinutes.value ? { actualDurationMinutes: Number(actualMinutes.value) } : {}),
      ...extra,
    })
    question.value = null
    askDuration.value = false
    actualMinutes.value = ''
    announceCompletion(before)
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      const body = error as unknown as { fieldErrors: Record<string, string> }
      void body
      question.value = error.message.includes('Unteraufgaben')
        ? { kind: 'subtasks', count: props.task.openSubtaskCount }
        : { kind: 'blocked', message: error.message }
      return
    }
    question.value = { kind: 'blocked', message: 'Die Aufgabe konnte nicht abgeschlossen werden.' }
  }
}
</script>

<template>
  <div class="border-b last:border-b-0">
    <div class="flex items-start gap-3 px-3 py-2.5">
      <button
        type="button"
        class="touch-hit mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors"
        :class="
          isDone
            ? 'border-success bg-success text-white'
            : isBlocked
              ? 'border-warning text-warning'
              : 'border-muted-foreground/40 hover:border-foreground'
        "
        :aria-label="isDone ? 'Wieder öffnen' : 'Abschliessen'"
        :disabled="complete.isPending.value || reopen.isPending.value"
        @click="toggle"
      >
        <span v-if="isDone" aria-hidden="true" class="text-xs leading-none">✓</span>
      </button>

      <button type="button" class="min-w-0 flex-1 text-left" @click="emit('edit', task)">
        <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span class="text-sm" :class="isDone ? 'text-muted-foreground line-through' : ''">
            {{ task.title }}
          </span>
          <span
            v-if="task.priority !== 'NONE'"
            class="text-xs"
            :class="PRIORITY_CLASSES[task.priority]"
          >
            {{ PRIORITY_LABELS[task.priority] }}
          </span>
        </div>

        <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <TaskTags v-if="TAGS_ENABLED" :color="task.color" :tag-ids="task.tagIds" />

          <!-- Überfällige werden nur farblich markiert, nicht umsortiert. -->
          <span
            v-if="task.latestEndAt"
            :class="task.isOverdue ? 'font-medium text-destructive' : ''"
          >
            bis {{ formatDeadline(task.latestEndAt) }}
          </span>

          <span v-if="task.estimatedDurationMinutes">
            {{ formatDuration(task.estimatedDurationMinutes) }}
          </span>

          <!-- Nach dem Abhaken zählt, was es gekostet hat; davor, was schon
               im Kalender steht. Beides nebeneinander wäre eine Zahlenreihe,
               die niemand mehr liest. -->
          <span v-if="isDone && task.actualDurationMinutes">
            {{ formatDuration(task.actualDurationMinutes) }} gebraucht
          </span>
          <span
            v-else-if="task.plannedMinutes > 0"
            class="flex items-center gap-1"
            title="Im Kalender eingeplant"
          >
            <CalendarClock class="size-3" aria-hidden="true" />
            {{ formatDuration(task.plannedMinutes) }} eingeplant
          </span>

          <span v-if="task.subtaskCount > 0">
            {{ task.subtaskCount - task.openSubtaskCount }}/{{ task.subtaskCount }} Unteraufgaben
          </span>

          <span v-if="isBlocked" class="text-warning-foreground">
            blockiert durch {{ task.blockedBy.map((b) => b.title).join(', ') }}
          </span>

          <span v-if="task.commentCount > 0">{{ task.commentCount }} Kommentare</span>
        </div>
      </button>

      <!-- Ein Einkauf: der Korb führt direkt in den Ladenmodus — dorthin will,
           wer im Laden steht, nicht in den Aufgabendialog. -->
      <RouterLink
        v-if="task.shopId"
        :to="{ name: 'besorgen-laden', params: { shopId: task.shopId } }"
        class="-my-1 -mr-1 flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        aria-label="Einkaufsliste öffnen"
        :title="task.shopName ? `Einkaufsliste ${task.shopName}` : 'Einkaufsliste öffnen'"
      >
        <ShoppingBasket class="size-4" aria-hidden="true" />
      </RouterLink>
    </div>

    <!-- Rückfrage: Ist-Dauer -->
    <div v-if="askDuration" class="border-t bg-muted/40 px-3 py-2.5">
      <form class="flex flex-wrap items-end gap-2" @submit.prevent="send({})">
        <label class="text-sm">
          <span class="block text-xs text-muted-foreground">Tatsächlich gebraucht (Minuten)</span>
          <input
            v-model="actualMinutes"
            type="number"
            min="1"
            class="mt-1 h-9 w-32 rounded-md border border-input bg-background px-2 text-sm"
          />
        </label>
        <!-- Woher die vorbelegte Zahl kommt. Ohne diesen Satz steht dort eine
             Zahl, die der Benutzer nicht eingetippt hat und nicht einordnen
             kann — und dann bestätigt er sie blind. -->
        <span class="pb-2 text-xs text-muted-foreground">
          <template v-if="task.actualDurationMinutes">zuletzt erfasst</template>
          <template v-else-if="task.suggestedActualDurationMinutes">
            aus {{ formatDuration(task.suggestedActualDurationMinutes) }} eingeplanter Zeit
          </template>
          <template v-else-if="task.estimatedDurationMinutes">
            geschätzt waren {{ formatDuration(task.estimatedDurationMinutes) }}
          </template>
        </span>
        <Button type="submit" size="sm" :loading="complete.isPending.value">Abschliessen</Button>
        <Button type="button" size="sm" variant="ghost" @click="cancel">Abbrechen</Button>
      </form>
    </div>

    <!-- Rückfrage: offene Unteraufgaben -->
    <Alert v-if="question?.kind === 'subtasks'" variant="warning" class="mx-3 mb-3">
      <p>Diese Aufgabe hat {{ question.count }} offene Unteraufgaben.</p>
      <div class="mt-2 flex flex-wrap gap-2">
        <Button size="sm" @click="send({ completeSubtasks: true })">Alle mit abschliessen</Button>
        <Button size="sm" variant="ghost" @click="cancel">Abbrechen</Button>
      </div>
    </Alert>

    <!-- Rückfrage: Statussperre aus Abhängigkeiten -->
    <Alert v-if="question?.kind === 'blocked'" variant="warning" class="mx-3 mb-3">
      <p>{{ question.message }}</p>
      <div class="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" @click="send({ overrideDependencyLock: true })">
          Trotzdem abschliessen
        </Button>
        <Button size="sm" variant="ghost" @click="cancel">Abbrechen</Button>
      </div>
    </Alert>
  </div>
</template>
