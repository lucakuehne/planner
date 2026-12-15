<script setup lang="ts">
import type { ShipmentActionResultDto, ShipmentDto } from '@planner/shared'
import { computed, ref } from 'vue'
import { usePlanErrand, useShops } from '@/api/queries'
import FormField from '@/components/FormField.vue'
import Button from '@/components/ui/Button.vue'
import { useProcurementUndo } from '@/composables/useProcurementUndo'
import ProcurementDialogFrame from './ProcurementDialogFrame.vue'
import ShopSelect from './ShopSelect.vue'
import { errandNotice } from './errandNotice'
import { formatPlainDate } from './procurementFormat'

/**
 * «Abholen einplanen …» bzw. «Abgeben einplanen …» — nachträglich.
 *
 * Das Paket hängt sich an einen Gang zu diesem Ort, der vor der Frist liegt;
 * gibt es keinen, entsteht eine kurze Aufgabe mit der Frist als Deadline.
 */
const props = defineProps<{ shipment: ShipmentDto }>()
const emit = defineEmits<{ close: []; done: [ShipmentActionResultDto] }>()

const shops = useShops()
const planErrand = usePlanErrand()
const { announceResult } = useProcurementUndo()

const isPickup = computed(() => props.shipment.direction === 'IN')
const placeId = ref<string | null>(props.shipment.pickupShopId)
const error = ref('')

const deadline = computed(() =>
  isPickup.value ? props.shipment.pickupUntil : props.shipment.sendBy,
)

async function submit(): Promise<void> {
  error.value = ''
  if (!placeId.value) {
    error.value = isPickup.value ? 'Wo holst du es ab?' : 'Wo gibst du es auf?'
    return
  }
  try {
    const result = await planErrand.mutateAsync({
      id: props.shipment.id,
      body: { placeShopId: placeId.value },
    })
    announceResult(
      isPickup.value ? 'Abholen eingeplant' : 'Abgeben eingeplant',
      errandNotice(result, 'War schon eingeplant'),
      result,
    )
    emit('done', result)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Das hat nicht geklappt.'
  }
}
</script>

<template>
  <ProcurementDialogFrame
    :title="isPickup ? 'Abholen einplanen' : 'Abgeben einplanen'"
    :subtitle="shipment.title"
    narrow
    stacked
    testid="plan-errand-dialog"
    @close="emit('close')"
  >
    <form id="errand-form" class="space-y-4" @submit.prevent="submit">
      <FormField id="errand-place" :label="isPickup ? 'Abholen bei' : 'Abgeben bei'">
        <ShopSelect
          id="errand-place"
          v-model="placeId"
          store-only
          :shops="shops.data.value ?? []"
          :invalid="Boolean(error) && !placeId"
        />
      </FormField>
      <p class="text-sm text-muted-foreground">
        Frist: {{ deadline ? formatPlainDate(deadline) : 'keine' }}
      </p>
      <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
    </form>
    <template #footer>
      <Button variant="ghost" @click="emit('close')">Abbrechen</Button>
      <Button type="submit" form="errand-form" :loading="planErrand.isPending.value">
        Einplanen
      </Button>
    </template>
  </ProcurementDialogFrame>
</template>
