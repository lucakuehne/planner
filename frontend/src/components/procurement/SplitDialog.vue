<script setup lang="ts">
import type { ShipmentActionResultDto, ShipmentDto, SplitShipmentRequest } from '@planner/shared'
import { computed, reactive, ref } from 'vue'
import { useSplitShipment } from '@/api/queries'
import FormField from '@/components/FormField.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { useProcurementUndo } from '@/composables/useProcurementUndo'
import ProcurementDialogFrame from './ProcurementDialogFrame.vue'

/**
 * «Aufteilen …»: die Bestellung kommt in zwei Paketen.
 *
 * Je Artikel: ins neue Paket **verschieben**, in **beiden** (4 Stühle, 2 und
 * 2 — mit Mengenvermerk) oder **bleibt**. Beide Pakete tragen danach
 * dieselbe Bestellnummer; nur so weiss die Anwendung, dass sie
 * zusammengehören («Paket 1 von 2»). Hat die Quelle keine, ist sie Pflicht.
 */
const props = defineProps<{ shipment: ShipmentDto }>()
const emit = defineEmits<{ close: []; done: [ShipmentActionResultDto] }>()

const split = useSplitShipment()
const { announceResult } = useProcurementUndo()

type Mode = 'MOVE' | 'SHARE' | 'STAY'
const MODES: Array<{ value: Mode; label: string }> = [
  { value: 'MOVE', label: 'verschieben' },
  { value: 'SHARE', label: 'in beiden' },
  { value: 'STAY', label: 'bleibt' },
]

const choices = reactive(
  Object.fromEntries(
    props.shipment.items.map((item) => [
      item.itemId,
      { mode: 'STAY' as Mode, newNote: '', remainingNote: item.quantityNote ?? '' },
    ]),
  ),
)
const orderRef = ref(props.shipment.orderRef ?? '')
const title = ref('')
const error = ref('')
const fieldErrors = ref<Record<string, string>>({})

const needsRef = computed(() => !props.shipment.orderRef)

async function submit(): Promise<void> {
  error.value = ''
  fieldErrors.value = {}
  const reference = orderRef.value.trim()
  if (!reference) {
    fieldErrors.value = {
      orderRef: 'Damit die Pakete zusammengehören, braucht es eine Bestellnummer.',
    }
    return
  }
  const moves: SplitShipmentRequest['moves'] = []
  for (const item of props.shipment.items) {
    const choice = choices[item.itemId]
    if (!choice || choice.mode === 'STAY') continue
    moves.push({
      itemId: item.itemId,
      mode: choice.mode,
      quantityNote: choice.newNote.trim() || null,
      ...(choice.mode === 'SHARE'
        ? { remainingQuantityNote: choice.remainingNote.trim() || null }
        : {}),
    })
  }
  const body: SplitShipmentRequest = { moves }
  if (reference !== props.shipment.orderRef) body.orderRef = reference
  if (title.value.trim()) body.title = title.value.trim()
  try {
    const result = await split.mutateAsync({ id: props.shipment.id, body })
    announceResult('Aufgeteilt', result.created?.title ?? 'Zweites Paket angelegt', result)
    emit('done', result)
  } catch (cause) {
    const apiError = cause as { message?: string; fieldErrors?: Record<string, string> }
    error.value = apiError.message ?? 'Das Aufteilen hat nicht geklappt.'
    fieldErrors.value = apiError.fieldErrors ?? {}
  }
}
</script>

<template>
  <ProcurementDialogFrame
    title="Aufteilen"
    :subtitle="shipment.title"
    stacked
    testid="split-dialog"
    @close="emit('close')"
  >
    <form id="split-form" class="space-y-4" @submit.prevent="submit">
      <FormField
        id="split-ref"
        label="Bestellnummer"
        :hint="needsRef ? 'Damit die Pakete zusammengehören' : 'gilt für beide Pakete'"
        :error="fieldErrors.orderRef"
      >
        <Input id="split-ref" v-model="orderRef" :invalid="Boolean(fieldErrors.orderRef)" />
      </FormField>
      <FormField id="split-title" label="Titel des neuen Pakets" hint="optional">
        <Input id="split-title" v-model="title" />
      </FormField>

      <p v-if="shipment.items.length === 0" class="text-sm text-muted-foreground">
        Diese Sendung hat keine Artikel — das neue Paket bleibt leer.
      </p>
      <fieldset
        v-for="item in shipment.items"
        :key="item.itemId"
        class="space-y-2 rounded-lg border p-3"
      >
        <legend class="px-1 text-sm font-medium">
          {{ item.name }}
          <span v-if="item.quantityNote || item.quantity" class="font-normal text-muted-foreground">
            ({{ item.quantityNote ?? item.quantity }})
          </span>
        </legend>
        <div class="flex flex-wrap gap-1" role="radiogroup" :aria-label="`${item.name}: wohin`">
          <button
            v-for="mode in MODES"
            :key="mode.value"
            type="button"
            role="radio"
            class="h-11 rounded-full border px-3 text-sm sm:h-9"
            :class="
              choices[item.itemId]!.mode === mode.value
                ? 'border-foreground bg-foreground text-background'
                : 'text-muted-foreground hover:bg-accent'
            "
            :aria-checked="choices[item.itemId]!.mode === mode.value"
            @click="choices[item.itemId]!.mode = mode.value"
          >
            {{ mode.label }}
          </button>
        </div>
        <div v-if="choices[item.itemId]!.mode !== 'STAY'" class="grid gap-2 sm:grid-cols-2">
          <div class="space-y-1">
            <label :for="`split-new-${item.itemId}`" class="text-xs text-muted-foreground">
              Menge im neuen Paket
            </label>
            <Input :id="`split-new-${item.itemId}`" v-model="choices[item.itemId]!.newNote" />
          </div>
          <div v-if="choices[item.itemId]!.mode === 'SHARE'" class="space-y-1">
            <label :for="`split-old-${item.itemId}`" class="text-xs text-muted-foreground">
              Menge im alten Paket
            </label>
            <Input :id="`split-old-${item.itemId}`" v-model="choices[item.itemId]!.remainingNote" />
          </div>
        </div>
      </fieldset>
      <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
    </form>
    <template #footer>
      <Button variant="ghost" @click="emit('close')">Abbrechen</Button>
      <Button type="submit" form="split-form" :loading="split.isPending.value">Aufteilen</Button>
    </template>
  </ProcurementDialogFrame>
</template>
