<script setup lang="ts">
import type { ShipmentActionResultDto, ShipmentDto } from '@planner/shared'
import { ref } from 'vue'
import { useRemoveDeliveryWindow, useSetDeliveryWindow } from '@/api/queries'
import FormField from '@/components/FormField.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { inputsToIso, isoToDayInput, isoToTimeInput } from '@/composables/useFormat'
import { useProcurementUndo } from '@/composables/useProcurementUndo'
import ProcurementDialogFrame from './ProcurementDialogFrame.vue'
import { todayPlain } from './procurementFormat'

/**
 * «Lieferfenster …»: der Kurier kommt Do zwischen 8 und 12 Uhr.
 *
 * Daraus wird ein Termin, der **keine** Zeit belegt (man ist ja nur zu
 * Hause, nicht beschäftigt). «Bestätigt» aus = vorläufiger Termin. Wird der
 * Termin auf «Durchgeführt» gesetzt, gilt das Paket als erhalten.
 */
const props = defineProps<{ shipment: ShipmentDto }>()
const emit = defineEmits<{ close: []; done: [ShipmentActionResultDto] }>()

const setWindow = useSetDeliveryWindow()
const removeWindow = useRemoveDeliveryWindow()
const { announceResult } = useProcurementUndo()

const event = props.shipment.event
const day = ref(event ? isoToDayInput(event.startsAt) : (props.shipment.expectedOn ?? todayPlain()))
const from = ref(event && !event.isAllDay ? isoToTimeInput(event.startsAt) : '08:00')
const to = ref(event && !event.isAllDay ? isoToTimeInput(event.endsAt) : '12:00')
const confirmed = ref(event ? event.status !== 'PROVISIONAL' : false)
const error = ref('')

async function submit(): Promise<void> {
  error.value = ''
  const startsAt = inputsToIso(day.value, from.value)
  const endsAt = inputsToIso(day.value, to.value)
  if (!startsAt || !endsAt || !from.value || !to.value) {
    error.value = 'Tag und Zeiten fehlen.'
    return
  }
  if (endsAt <= startsAt) {
    error.value = 'Das Fenster endet vor seinem Beginn.'
    return
  }
  try {
    const result = await setWindow.mutateAsync({
      id: props.shipment.id,
      body: { startsAt, endsAt, confirmed: confirmed.value },
    })
    announceResult('Lieferfenster', `${from.value}–${to.value} eingetragen`, result)
    emit('done', result)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Das hat nicht geklappt.'
  }
}

async function remove(): Promise<void> {
  error.value = ''
  try {
    const result = await removeWindow.mutateAsync({ id: props.shipment.id })
    announceResult('Lieferfenster', 'Entfernt — das Datum bleibt als «erwartet» stehen.', result)
    emit('done', result)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Das hat nicht geklappt.'
  }
}
</script>

<template>
  <ProcurementDialogFrame
    title="Lieferfenster"
    :subtitle="shipment.title"
    narrow
    stacked
    testid="delivery-window-dialog"
    @close="emit('close')"
  >
    <form id="window-form" class="space-y-4" @submit.prevent="submit">
      <FormField id="window-day" label="Tag">
        <Input id="window-day" v-model="day" type="date" />
      </FormField>
      <div class="grid grid-cols-2 gap-3">
        <FormField id="window-from" label="Von">
          <Input id="window-from" v-model="from" type="time" />
        </FormField>
        <FormField id="window-to" label="Bis">
          <Input id="window-to" v-model="to" type="time" />
        </FormField>
      </div>
      <label class="flex min-h-11 items-center gap-3 text-sm">
        <input v-model="confirmed" type="checkbox" role="switch" class="size-5" />
        bestätigt
        <span class="text-muted-foreground">(sonst vorläufig)</span>
      </label>
      <p class="text-xs text-muted-foreground">
        Der Termin belegt keine Zeit. «Durchgeführt» markiert die Sendung als erhalten.
      </p>
      <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
    </form>
    <template #footer>
      <Button
        v-if="shipment.event"
        variant="ghost"
        class="mr-auto text-destructive"
        :loading="removeWindow.isPending.value"
        @click="remove"
      >
        Fenster entfernen
      </Button>
      <Button variant="ghost" @click="emit('close')">Abbrechen</Button>
      <Button type="submit" form="window-form" :loading="setWindow.isPending.value">
        Speichern
      </Button>
    </template>
  </ProcurementDialogFrame>
</template>
