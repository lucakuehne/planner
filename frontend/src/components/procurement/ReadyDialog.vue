<script setup lang="ts">
import type { ShipmentActionResultDto, ShipmentDto } from '@planner/shared'
import { ref } from 'vue'
import { useMarkShipmentReady, useShops } from '@/api/queries'
import FormField from '@/components/FormField.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { useProcurementUndo } from '@/composables/useProcurementUndo'
import ProcurementDialogFrame from './ProcurementDialogFrame.vue'
import ShopSelect from './ShopSelect.vue'
import { errandNotice } from './errandNotice'

/**
 * «Liegt bereit …»: der Abholschein ist da.
 *
 * Wo und bis wann abholen — und, vorangehakt, «Abholen einplanen»: dann
 * hängt das Paket an einem Gang zu diesem Ort vor der Frist, oder es
 * entsteht eine kurze Aufgabe mit der Abholfrist als Deadline.
 */
const props = defineProps<{ shipment: ShipmentDto }>()
const emit = defineEmits<{ close: []; done: [ShipmentActionResultDto] }>()

const shops = useShops()
const markReady = useMarkShipmentReady()
const { announceResult } = useProcurementUndo()

const placeId = ref<string | null>(props.shipment.pickupShopId)
const until = ref(props.shipment.pickupUntil ?? '')
const plan = ref(true)
const error = ref('')
const fieldErrors = ref<Record<string, string>>({})

async function submit(): Promise<void> {
  error.value = ''
  fieldErrors.value = {}
  try {
    const result = await markReady.mutateAsync({
      id: props.shipment.id,
      body: {
        pickupShopId: placeId.value,
        pickupUntil: until.value || null,
        planPickup: plan.value,
      },
    })
    announceResult('Liegt bereit', errandNotice(result, result.shipment.title), result)
    emit('done', result)
  } catch (cause) {
    const apiError = cause as { message?: string; fieldErrors?: Record<string, string> }
    error.value = apiError.message ?? 'Das hat nicht geklappt.'
    fieldErrors.value = apiError.fieldErrors ?? {}
  }
}
</script>

<template>
  <ProcurementDialogFrame
    title="Liegt bereit"
    :subtitle="shipment.title"
    narrow
    stacked
    testid="ready-dialog"
    @close="emit('close')"
  >
    <form id="ready-form" class="space-y-4" @submit.prevent="submit">
      <FormField id="ready-place" label="Abholen bei" :error="fieldErrors.pickupShopId">
        <ShopSelect
          id="ready-place"
          v-model="placeId"
          store-only
          :shops="shops.data.value ?? []"
          none-label="Ort offen"
        />
      </FormField>
      <FormField
        id="ready-until"
        label="Abholen bis"
        hint="optional"
        :error="fieldErrors.pickupUntil"
      >
        <Input id="ready-until" v-model="until" type="date" />
      </FormField>
      <label class="flex min-h-11 items-center gap-3 text-sm">
        <input v-model="plan" type="checkbox" class="size-5" />
        Abholen einplanen
      </label>
      <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
    </form>
    <template #footer>
      <Button variant="ghost" @click="emit('close')">Abbrechen</Button>
      <Button type="submit" form="ready-form" :loading="markReady.isPending.value">
        Liegt bereit
      </Button>
    </template>
  </ProcurementDialogFrame>
</template>
