<script setup lang="ts">
import type { DictationExistingDuplicate } from '@planner/shared'
import { X } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { useEvent, useProcurementItem, useShipment, useTask } from '@/api/queries'
import {
  formatDeadline,
  formatPlainDay,
  formatTime,
  formatWeekday,
  formatDayMonth,
  ITEM_STATE_LABELS,
  SHIPMENT_STATE_LABELS,
} from '@/composables/useFormat'
import { useModalFocus } from '@/composables/useModalFocus'

/**
 * Der bestehende Eintrag hinter «Mögliches Duplikat von: …», klein und nur
 * zum Lesen, ohne die Prüfliste zu verlassen. Termine nehmen auch einen
 * Instanzschlüssel einer Serie.
 *
 * Auf dem Telefon ein Blatt von unten, ab `md` mittig über dem Fenster «Neu
 * erfassen» (`z-[70]`: über Fenster und Meldungen; `docs/spec-diktat-geraete-stufe2.md`,
 * A.1).
 */
const props = withDefaults(
  defineProps<{
    duplicate: DictationExistingDuplicate
    /** Bei Änderungskarten «Gewählter Eintrag». */
    heading?: string
  }>(),
  { heading: 'Mögliches Duplikat von' },
)
const emit = defineEmits<{ close: [] }>()

/** Fokus beim Öffnen auf «Schliessen», Tab im Kreis, beim Schliessen zurück, wo er war. */
const dialogRoot = ref<HTMLElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
useModalFocus(dialogRoot, { initialFocus: () => closeButton.value })

const idOf = (kind: DictationExistingDuplicate['entityKind']) =>
  computed(() => (props.duplicate.entityKind === kind ? props.duplicate.entityId : null))

const task = useTask(idOf('TASK'))
const event = useEvent(idOf('EVENT'))
const item = useProcurementItem(idOf('ITEM'))
const shipment = useShipment(idOf('SHIPMENT'))

const query = computed(() => {
  switch (props.duplicate.entityKind) {
    case 'TASK':
      return task
    case 'EVENT':
      return event
    case 'ITEM':
      return item
    case 'SHIPMENT':
      return shipment
  }
  return task
})

interface Line {
  label: string
  value: string
}

const details = computed<{ title: string; lines: Line[] } | null>(() => {
  switch (props.duplicate.entityKind) {
    case 'TASK': {
      const value = task.data.value
      if (!value) return null
      return {
        title: value.title,
        lines: [
          { label: 'Status', value: value.statusName },
          { label: 'bis', value: formatDeadline(value.latestEndAt) },
        ],
      }
    }
    case 'EVENT': {
      const value = event.data.value
      if (!value) return null
      const when =
        value.isAllDay && value.startDate
          ? value.endDate && value.endDate !== value.startDate
            ? `${formatPlainDay(value.startDate)} bis ${formatPlainDay(value.endDate)}`
            : formatPlainDay(value.startDate)
          : `${formatWeekday(value.startsAt)} ${formatDayMonth(value.startsAt)}, ${formatTime(value.startsAt)} bis ${formatTime(value.endsAt)}`
      const lines: Line[] = [{ label: 'Wann', value: when }]
      if (value.location) lines.push({ label: 'Ort', value: value.location })
      return { title: value.title, lines }
    }
    case 'ITEM': {
      const value = item.data.value
      if (!value) return null
      const lines: Line[] = [
        { label: 'Stand', value: ITEM_STATE_LABELS[value.state] ?? value.state },
      ]
      if (value.quantity) lines.push({ label: 'Menge', value: value.quantity })
      if (value.neededBy) lines.push({ label: 'bis', value: formatPlainDay(value.neededBy) })
      return { title: value.name, lines }
    }
    case 'SHIPMENT': {
      const value = shipment.data.value
      if (!value) return null
      const lines: Line[] = [
        { label: 'Stand', value: SHIPMENT_STATE_LABELS[value.state] ?? value.state },
      ]
      if (value.shopName) lines.push({ label: 'Händler', value: value.shopName })
      if (value.tracking) lines.push({ label: 'Sendungsnr.', value: value.tracking })
      return { title: value.title, lines }
    }
  }
  return null
})
</script>

<template>
  <div
    ref="dialogRoot"
    class="fixed inset-0 z-[70] flex items-end bg-black/40 focus:outline-none md:items-center md:justify-center md:p-4"
    role="dialog"
    aria-modal="true"
    tabindex="-1"
    aria-label="Bestehender Eintrag"
    @click.self="emit('close')"
    @keydown.esc="emit('close')"
  >
    <div
      class="w-full space-y-3 rounded-t-xl border-t bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-lg md:max-w-md md:rounded-xl md:border md:pb-4"
    >
      <div class="flex items-start justify-between gap-2">
        <div>
          <p class="text-xs text-muted-foreground">{{ heading }}</p>
          <p class="font-medium">{{ duplicate.label }}</p>
        </div>
        <button
          ref="closeButton"
          type="button"
          class="flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-accent"
          aria-label="Schliessen"
          @click="emit('close')"
        >
          <X class="size-5" aria-hidden="true" />
        </button>
      </div>

      <p v-if="query.isLoading.value" class="text-sm text-muted-foreground">Wird geladen …</p>
      <p v-else-if="query.isError.value" class="text-sm text-muted-foreground">
        Der Eintrag lässt sich gerade nicht laden (gelöscht oder kein Empfang).
      </p>
      <dl v-else-if="details" class="space-y-1 text-sm">
        <div class="font-medium">{{ details.title }}</div>
        <div v-for="line in details.lines" :key="line.label" class="flex gap-2">
          <dt class="text-muted-foreground">{{ line.label }}</dt>
          <dd>{{ line.value }}</dd>
        </div>
      </dl>
      <p class="text-xs text-muted-foreground">
        Willst du den Eintrag trotzdem, setze den Haken an der Karte.
      </p>
    </div>
  </div>
</template>
