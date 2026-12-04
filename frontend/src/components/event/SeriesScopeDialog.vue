<script setup lang="ts">
import type { SeriesEditScope } from '@planner/shared'
import { ref, useId } from 'vue'
import Button from '@/components/ui/Button.vue'
import { useModalFocus } from '@/composables/useModalFocus'

/**
 * Die Rückfrage vor jeder Änderung an einer Serie.
 *
 * Sie ist keine Bestätigung, sondern eine **Entscheidung**: „nur dieser",
 * „dieser und alle folgenden" oder „alle". Ohne sie müsste die Anwendung
 * raten, und jede Antwort wäre in der Hälfte der Fälle falsch — einmal ändert
 * jemand einen verschobenen Einzeltermin, das nächste Mal den Rhythmus der
 * ganzen Reihe.
 *
 * Kein Vorgabeknopf und keine Auswahl im Voraus: die drei Fälle sind
 * gleichrangig, und der mittlere ist der, den man am wenigsten rückgängig
 * machen kann.
 */
defineProps<{
  open: boolean
  /** Löschen formuliert anders als Ändern. */
  mode: 'update' | 'delete'
  title: string
}>()
const emit = defineEmits<{ choose: [SeriesEditScope]; cancel: [] }>()

/*
 * Fokus beim Öffnen auf das Fenster selbst, nicht auf eine der drei
 * Antworten: Es gibt bewusst keinen Vorgabeknopf, den Enter auslösen dürfte.
 */
const dialogRoot = ref<HTMLElement | null>(null)
useModalFocus(dialogRoot)
const headingId = useId()
const questionId = useId()
</script>

<template>
  <div
    v-if="open"
    ref="dialogRoot"
    class="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 focus:outline-none sm:items-center sm:p-4"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="headingId"
    :aria-describedby="questionId"
    tabindex="-1"
    @click.self="emit('cancel')"
  >
    <div class="w-full max-w-md rounded-t-xl border bg-card p-6 shadow-lg sm:rounded-xl">
      <h3 :id="headingId" class="text-base font-semibold">
        {{ mode === 'delete' ? 'Serientermin löschen' : 'Serientermin ändern' }}
      </h3>
      <p :id="questionId" class="mt-1 text-sm text-muted-foreground">
        „{{ title }}" gehört zu einer Wiederholung. Was soll
        {{ mode === 'delete' ? 'gelöscht' : 'geändert' }} werden?
      </p>

      <div class="mt-4 flex flex-col gap-2">
        <Button variant="outline" @click="emit('choose', 'this')">Nur dieser Termin</Button>
        <Button variant="outline" @click="emit('choose', 'this_and_future')">
          Dieser und alle folgenden
        </Button>
        <Button variant="outline" @click="emit('choose', 'all')">Alle Termine der Serie</Button>
      </div>

      <!-- Der Hinweis steht fest da und wird nicht erst bei Bedarf eingeblendet:
           wer ihn einmal gelesen hat, weiss, was „alle" nicht anfasst. -->
      <p class="mt-3 text-xs text-muted-foreground">
        Abweichende Termine behalten ihre eigenen Daten. Passt die neue Regel nicht mehr zu ihnen,
        bleiben sie als Einzeltermine bestehen.
      </p>

      <div class="mt-4 flex justify-end">
        <Button variant="ghost" size="sm" @click="emit('cancel')">Abbrechen</Button>
      </div>
    </div>
  </div>
</template>
