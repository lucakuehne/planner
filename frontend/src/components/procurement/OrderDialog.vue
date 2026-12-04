<script setup lang="ts">
import type { CreateShipmentRequest, ProcurementItemDto } from '@planner/shared'
import { RotateCcw } from 'lucide-vue-next'
import { computed, reactive, ref } from 'vue'
import { useCreateShipment, useProcurementItems, useRelistItem, useShops } from '@/api/queries'
import FormField from '@/components/FormField.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { useProcurementUndo } from '@/composables/useProcurementUndo'
import ProcurementDialogFrame from './ProcurementDialogFrame.vue'
import ShopSelect from './ShopSelect.vue'
import { formatPlainDate } from './procurementFormat'

/**
 * «Bestellt bei …»: aus den gewählten Artikeln wird eine erwartete Sendung.
 *
 * Händler vorbelegt mit dem gemeinsamen Hauptladen der Auswahl, sonst dem
 * ersten Online-Laden. Je Artikel lässt sich vermerken, wie viel davon in
 * diesem Paket kommt («2 von 4 Stühlen»).
 *
 * Ist ein Artikel inzwischen besorgt (anderes Gerät, zweiter Tab), lehnt der
 * Server ab (409): dann steht er hier mit «Wieder auf die Liste?».
 */
const props = defineProps<{ items: ProcurementItemDto[] }>()
const emit = defineEmits<{ close: []; ordered: [] }>()

const shops = useShops()
const createShipment = useCreateShipment()
const relist = useRelistItem()
const { announceResult } = useProcurementUndo()
// Für die 409-Klärung: der frische Stand der gewählten Artikel.
const list = useProcurementItems({ acquiredLimit: 50 }, false)

function initialShop(): string | null {
  const mains = new Set(props.items.map((item) => item.mainShopId))
  if (mains.size === 1) {
    const [main] = [...mains]
    if (main) return main
  }
  return (shops.data.value ?? []).find((shop) => shop.kind === 'ONLINE')?.id ?? null
}

const shopId = ref<string | null>(initialShop())
const orderRef = ref('')
const carrier = ref('')
const tracking = ref('')
const expectedOn = ref('')
const notes = reactive<Record<string, string>>({})
const error = ref('')
const fieldErrors = ref<Record<string, string>>({})
const blocked = ref<ProcurementItemDto[]>([])

const expectedLabel = computed(() => (expectedOn.value ? formatPlainDate(expectedOn.value) : ''))

async function submit(): Promise<void> {
  error.value = ''
  fieldErrors.value = {}
  blocked.value = []
  const body: CreateShipmentRequest = {
    direction: 'IN',
    shopId: shopId.value,
    orderRef: orderRef.value.trim() || null,
    carrier: carrier.value.trim() || null,
    tracking: tracking.value.trim() || null,
    expectedOn: expectedOn.value || null,
    items: props.items.map((item) => ({
      itemId: item.id,
      quantityNote: notes[item.id]?.trim() || null,
    })),
  }
  try {
    const result = await createShipment.mutateAsync(body)
    announceResult('Bestellung erfasst', result.shipment.title, result)
    emit('ordered')
  } catch (cause) {
    const apiError = cause as {
      status?: number
      code?: string
      message?: string
      fieldErrors?: Record<string, string>
    }
    error.value = apiError.message ?? 'Die Bestellung liess sich nicht erfassen.'
    fieldErrors.value = apiError.fieldErrors ?? {}
    if (apiError.status === 409 && (apiError.code ?? 'ITEM_ACQUIRED') === 'ITEM_ACQUIRED') {
      // Welche Artikel schon besorgt sind, sagt der frische Stand.
      const fresh = (await list.refetch()).data?.items ?? []
      const ids = new Set(props.items.map((item) => item.id))
      blocked.value = fresh.filter((item) => ids.has(item.id) && item.acquiredAt !== null)
    }
  }
}

async function relistBlocked(item: ProcurementItemDto): Promise<void> {
  try {
    await relist.mutateAsync(item.id)
    blocked.value = blocked.value.filter((entry) => entry.id !== item.id)
    if (blocked.value.length === 0) error.value = ''
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Das hat nicht geklappt.'
  }
}
</script>

<template>
  <ProcurementDialogFrame
    title="Bestellt bei …"
    :subtitle="items.length === 1 ? items[0]!.name : `${items.length} Artikel`"
    testid="order-dialog"
    @close="emit('close')"
  >
    <form id="order-form" class="space-y-4" @submit.prevent="submit">
      <FormField id="order-shop" label="Händler" :error="fieldErrors.shopId">
        <ShopSelect
          id="order-shop"
          v-model="shopId"
          :shops="shops.data.value ?? []"
          none-label="Kein Händler"
          new-kind="ONLINE"
        />
      </FormField>
      <div class="grid gap-3 sm:grid-cols-2">
        <FormField
          id="order-ref"
          label="Bestellnummer"
          hint="optional"
          :error="fieldErrors.orderRef"
        >
          <Input id="order-ref" v-model="orderRef" />
        </FormField>
        <FormField id="order-carrier" label="Versanddienst" :error="fieldErrors.carrier">
          <Input id="order-carrier" v-model="carrier" placeholder="Post, DHL …" />
        </FormField>
      </div>
      <FormField id="order-tracking" label="Sendungsnummer oder Link" :error="fieldErrors.tracking">
        <Input id="order-tracking" v-model="tracking" autocomplete="off" />
      </FormField>
      <FormField
        id="order-expected"
        label="Erwartet am"
        :hint="expectedLabel || 'optional'"
        :error="fieldErrors.expectedOn"
      >
        <Input id="order-expected" v-model="expectedOn" type="date" />
      </FormField>

      <fieldset class="space-y-2">
        <legend class="text-sm font-medium">Menge in diesem Paket</legend>
        <div v-for="item in items" :key="item.id" class="flex items-center gap-2">
          <label :for="`order-note-${item.id}`" class="min-w-0 flex-1 truncate text-sm">
            {{ item.name }}
            <span v-if="item.quantity" class="text-muted-foreground">({{ item.quantity }})</span>
          </label>
          <Input
            :id="`order-note-${item.id}`"
            v-model="notes[item.id]"
            class="w-32"
            placeholder="alles"
          />
        </div>
      </fieldset>

      <div v-if="error" class="space-y-2" role="alert">
        <p class="text-sm text-destructive">{{ error }}</p>
        <div
          v-for="item in blocked"
          :key="item.id"
          class="flex items-center gap-2 rounded-md border px-3 py-2 text-sm"
        >
          <span class="min-w-0 flex-1 truncate">{{ item.name }} ist besorgt.</span>
          <Button size="sm" variant="outline" @click="relistBlocked(item)">
            <RotateCcw class="size-4" aria-hidden="true" />
            Wieder auf die Liste?
          </Button>
        </div>
      </div>
    </form>

    <template #footer>
      <Button variant="ghost" @click="emit('close')">Abbrechen</Button>
      <Button
        type="submit"
        form="order-form"
        :loading="createShipment.isPending.value"
        :disabled="blocked.length > 0"
      >
        Bestellung erfassen
      </Button>
    </template>
  </ProcurementDialogFrame>
</template>
