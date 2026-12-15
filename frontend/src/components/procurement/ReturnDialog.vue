<script setup lang="ts">
import type { CreateReturnRequest, ShipmentActionResultDto, ShipmentDto } from '@planner/shared'
import { computed, reactive, ref, watch } from 'vue'
import { useCreateReturn, useShops } from '@/api/queries'
import FormField from '@/components/FormField.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { useProcurementUndo } from '@/composables/useProcurementUndo'
import ProcurementDialogFrame from './ProcurementDialogFrame.vue'
import ShopSelect from './ShopSelect.vue'
import { errandNotice } from './errandNotice'

/**
 * «Zurückschicken …»: aus einem erhaltenen Paket wird eine Rücksendung.
 *
 * Welche Artikel zurückgehen (alle vorgewählt), bis wann, wo man es aufgibt,
 * und ob Ersatz nötig ist — dann kommt der Artikel beim Abgeben wieder auf
 * die Liste. Mit Ort ist «Abgeben einplanen» vorangehakt.
 */
const props = defineProps<{ shipment: ShipmentDto }>()
const emit = defineEmits<{ close: []; done: [ShipmentActionResultDto] }>()

const shops = useShops()
const createReturn = useCreateReturn()
const { announceResult } = useProcurementUndo()

const chosen = reactive(Object.fromEntries(props.shipment.items.map((item) => [item.itemId, true])))
const sendBy = ref('')
const replaceNeeded = ref(false)
const placeId = ref<string | null>(null)
const plan = ref(false)
const title = ref('')
const error = ref('')
const fieldErrors = ref<Record<string, string>>({})

// Mit Ort vorangehakt, ohne Ort gibt es nichts einzuplanen.
watch(placeId, (place, before) => {
  if (place && !before) plan.value = true
  if (!place) plan.value = false
})

const selectedCount = computed(() => Object.values(chosen).filter(Boolean).length)

async function submit(): Promise<void> {
  error.value = ''
  fieldErrors.value = {}
  const body: CreateReturnRequest = {
    items: props.shipment.items
      .filter((item) => chosen[item.itemId])
      .map((item) => ({ itemId: item.itemId, quantityNote: item.quantityNote })),
    sendBy: sendBy.value || null,
    replaceNeeded: replaceNeeded.value,
    dropoffShopId: placeId.value,
    planDropoff: Boolean(placeId.value) && plan.value,
  }
  if (title.value.trim()) body.title = title.value.trim()
  try {
    const result = await createReturn.mutateAsync({ id: props.shipment.id, body })
    announceResult(
      'Rücksendung angelegt',
      errandNotice(result, result.created?.title ?? 'Rücksendung'),
      result,
    )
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
    title="Zurückschicken"
    :subtitle="shipment.title"
    stacked
    testid="return-dialog"
    @close="emit('close')"
  >
    <form id="return-form" class="space-y-4" @submit.prevent="submit">
      <fieldset v-if="shipment.items.length > 0" class="space-y-1">
        <legend class="text-sm font-medium">
          Was geht zurück?
          <span class="font-normal text-muted-foreground">
            {{ selectedCount }} von {{ shipment.items.length }}
          </span>
        </legend>
        <label
          v-for="item in shipment.items"
          :key="item.itemId"
          class="flex min-h-11 items-center gap-3 text-sm"
        >
          <input v-model="chosen[item.itemId]" type="checkbox" class="size-5" />
          <span class="min-w-0 flex-1 truncate">{{ item.name }}</span>
          <span v-if="item.quantityNote" class="text-xs text-muted-foreground">
            {{ item.quantityNote }}
          </span>
        </label>
      </fieldset>

      <FormField id="return-title" label="Titel" hint="leer = «Rücksendung …»">
        <Input id="return-title" v-model="title" />
      </FormField>
      <FormField id="return-by" label="Aufgeben bis" hint="optional" :error="fieldErrors.sendBy">
        <Input id="return-by" v-model="sendBy" type="date" />
      </FormField>
      <FormField id="return-place" label="Abgeben bei" :error="fieldErrors.dropoffShopId">
        <ShopSelect
          id="return-place"
          v-model="placeId"
          store-only
          :shops="shops.data.value ?? []"
          none-label="Ort offen"
        />
      </FormField>
      <label class="flex min-h-11 items-center gap-3 text-sm">
        <input v-model="replaceNeeded" type="checkbox" class="size-5" />
        Ersatz nötig
        <span class="text-muted-foreground">(kommt beim Abgeben wieder auf die Liste)</span>
      </label>
      <label v-if="placeId" class="flex min-h-11 items-center gap-3 text-sm">
        <input v-model="plan" type="checkbox" class="size-5" />
        Abgeben einplanen
      </label>
      <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
    </form>
    <template #footer>
      <Button variant="ghost" @click="emit('close')">Abbrechen</Button>
      <Button type="submit" form="return-form" :loading="createReturn.isPending.value">
        Rücksendung anlegen
      </Button>
    </template>
  </ProcurementDialogFrame>
</template>
