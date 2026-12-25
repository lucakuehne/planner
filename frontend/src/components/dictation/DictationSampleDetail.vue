<script setup lang="ts">
import type { DictationSampleUpdate } from '@planner/shared'
import { nextTick, ref } from 'vue'
import { ApiError } from '@/api/client'
import {
  useDeleteDictationSamples,
  useDictationSample,
  useUpdateDictationSample,
} from '@/api/queries'
import Button from '@/components/ui/Button.vue'
import { resultLabel, sampleRows, separateEntries } from '@/lib/dictation-samples'

/**
 * Ein aufbewahrtes Diktat: der ganze Text und je Karte Vorschlag der KI gegen
 * Übernommenes; auf dem Handy untereinander.
 */
const props = defineProps<{ id: string }>()

const sample = useDictationSample(props.id)
const update = useUpdateDictationSample()
const remove = useDeleteDictationSamples()
const error = ref('')
const confirming = ref(false)
const cancelButton = ref<{ $el: HTMLElement } | null>(null)
const deleteButton = ref<{ $el: HTMLElement } | null>(null)

/** Rückfrage auf und zu; der Fokus geht mit. */
function confirmDelete(asking: boolean): void {
  confirming.value = asking
  void nextTick(() => (asking ? cancelButton : deleteButton).value?.$el.focus())
}

async function run(action: () => Promise<unknown>): Promise<void> {
  error.value = ''
  try {
    await action()
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
  }
}
const change = (body: DictationSampleUpdate) =>
  run(() => update.mutateAsync({ id: props.id, body }))
</script>

<template>
  <div class="space-y-3 border-t bg-muted/30 p-3">
    <p v-if="error" class="text-destructive" role="alert">{{ error }}</p>
    <p v-if="!sample.data.value" class="text-muted-foreground">
      {{ sample.isError.value ? 'Lässt sich gerade nicht abrufen.' : 'Wird geladen …' }}
    </p>
    <template v-else>
      <p class="whitespace-pre-line break-words">{{ sample.data.value.text }}</p>
      <p v-if="sample.data.value.note" class="break-words text-muted-foreground">
        Notiz: {{ sample.data.value.note }}
      </p>

      <section
        v-for="card in sample.data.value.cards"
        :key="card.entryId"
        class="rounded-md border bg-background p-3"
      >
        <h3 class="pb-1 text-xs font-medium text-muted-foreground">
          {{ resultLabel(card) }}{{ card.duplicate ? ' (mögliches Duplikat)' : '' }}
        </h3>
        <div
          class="hidden gap-x-3 pb-1 text-xs text-muted-foreground sm:grid sm:grid-cols-[8rem_minmax(0,1fr)_minmax(0,1fr)]"
          aria-hidden="true"
        >
          <span />
          <span>Vorschlag der KI</span>
          <span v-if="card.adopted">Übernommen</span>
        </div>
        <dl class="space-y-1">
          <div
            v-for="row in sampleRows(card)"
            :key="row.field"
            class="gap-x-3 sm:grid sm:grid-cols-[8rem_minmax(0,1fr)_minmax(0,1fr)]"
          >
            <dt class="text-xs text-muted-foreground sm:text-sm">{{ row.label }}</dt>
            <dd class="whitespace-pre-line break-words">
              <span class="sr-only">Vorschlag der KI: </span>{{ row.proposed }}
            </dd>
            <dd
              v-if="row.adopted !== null"
              class="whitespace-pre-line break-words"
              :class="row.changed ? 'font-medium' : 'text-muted-foreground max-sm:sr-only'"
            >
              <span class="sm:sr-only">→ übernommen: </span>{{ row.adopted
              }}<span v-if="row.answered" class="font-normal text-muted-foreground">
                · per Antwort</span
              >
            </dd>
          </div>
        </dl>
        <p v-if="separateEntries(card).length > 0" class="break-words pt-1 font-medium">
          Als eigene Einträge übernommen: {{ separateEntries(card).join(', ') }}
        </p>
      </section>

      <div v-if="confirming" class="flex flex-wrap items-center gap-2">
        <span>Endgültig löschen?</span>
        <Button
          size="sm"
          variant="destructive"
          :loading="remove.isPending.value"
          @click="run(() => remove.mutateAsync(id))"
        >
          Löschen
        </Button>
        <Button ref="cancelButton" size="sm" variant="ghost" @click="confirmDelete(false)">
          Abbrechen
        </Button>
      </div>
      <div v-else class="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          :disabled="update.isPending.value"
          @click="change({ keep: !sample.data.value.keep })"
        >
          {{ sample.data.value.keep ? 'Nicht mehr behalten' : 'Behalten' }}
        </Button>
        <Button
          v-if="!sample.data.value.answer"
          size="sm"
          variant="outline"
          :disabled="update.isPending.value"
          @click="change({ evalCase: !sample.data.value.evalCase })"
        >
          {{ sample.data.value.evalCase ? 'Kein Messfall mehr' : 'Als Messfall markieren' }}
        </Button>
        <Button
          ref="deleteButton"
          size="sm"
          variant="ghost"
          class="text-destructive"
          @click="confirmDelete(true)"
        >
          Löschen
        </Button>
      </div>
      <p v-if="!sample.data.value.answer" class="text-xs text-muted-foreground">
        «Behalten» und Messfälle werden nicht automatisch gelöscht. Messfälle dienen dazu, die
        Erkennung an echten Diktaten zu prüfen.
      </p>
    </template>
  </div>
</template>
