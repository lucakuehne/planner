<script setup lang="ts">
import type { CreateShipmentRequest, ProcurementItemDto } from '@planner/shared'
import { RotateCcw } from 'lucide-vue-next'
import { computed, reactive, ref, watch } from 'vue'
import {
  useCreateShipment,
  useOrderItems,
  useProcurementItems,
  useRelistItem,
  useShops,
} from '@/api/queries'
import FormField from '@/components/FormField.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { showNotice } from '@/composables/useNotices'
import { useProcurementUndo } from '@/composables/useProcurementUndo'
import { orderable } from '@/lib/ordered-items'
import ProcurementDialogFrame from './ProcurementDialogFrame.vue'
import ShopSelect from './ShopSelect.vue'
import { formatPlainDate } from './procurementFormat'

/**
 * «Bestellt bei …»: die gewählten Artikel sind bestellt.
 *
 * Seit 22.12.2026 ist die Sendung **freiwillig** (eine Besorgung muss nicht
 * mit einer Sendung verknüpft sein): Ohne Haken bei «Paket als Sendung
 * verfolgen» werden die offenen Artikel als **bestellt** markiert (eigener
 * Zustand, mit Rückgängig). Sie bleiben grau im Abschnitt «Bestellt» der
 * Liste, bis man sie abhakt oder wieder offen setzt. Artikel, die schon
 * bestellt oder mit einem Paket unterwegs sind, bleiben dabei unberührt. Mit
 * dem Haken entsteht wie bisher eine erwartete Sendung; die Artikel bleiben
 * dann «unterwegs» auf der Liste.
 *
 * Händler (in beiden Fällen) vorbelegt mit dem gemeinsamen Hauptort der
 * Auswahl; ohne ihn nur fürs Paket mit dem ersten Online-Ort, sonst leer. Je Artikel lässt sich vermerken, wie
 * viel davon in diesem Paket kommt («2 von 4 Stühlen»).
 *
 * Ist ein Artikel inzwischen besorgt (anderes Gerät, zweiter Tab), lehnt der
 * Server die Sendung ab (409): dann steht er hier mit «Wieder auf die Liste?».
 */
const props = defineProps<{ items: ProcurementItemDto[] }>()
const emit = defineEmits<{ close: []; ordered: [] }>()

const shops = useShops()
const createShipment = useCreateShipment()
const orderItems = useOrderItems()
const relist = useRelistItem()
const { announceResult } = useProcurementUndo()
// Für die 409-Klärung: der frische Stand der gewählten Artikel.
const list = useProcurementItems({ acquiredLimit: 50 }, false)

/** Der gemeinsame Hauptort der Auswahl, sonst `null`. */
function commonMainShop(): string | null {
  const mains = new Set(props.items.map((item) => item.mainShopId))
  if (mains.size !== 1) return null
  const [main] = [...mains]
  return main ?? null
}

/** Fürs Paket: ohne gemeinsamen Hauptort der erste Online-Ort. */
function firstOnlineShop(): string | null {
  return (shops.data.value ?? []).find((shop) => shop.kind === 'ONLINE')?.id ?? null
}

/** Eine Sendung dazu anlegen? Angeboten, nicht vorausgesetzt. */
const track = ref(false)
/**
 * Ohne Haken nur der gemeinsame Hauptort: ein geratener Händler würde sonst
 * als «bestellt bei …» gespeichert. Mit Haken (Paket) wie bisher der erste
 * Online-Ort, solange niemand selbst gewählt hat.
 */
const shopId = ref<string | null>(commonMainShop())
const shopTouched = ref(false)
watch(track, (on) => {
  if (shopTouched.value) return
  shopId.value = on ? (commonMainShop() ?? firstOnlineShop()) : commonMainShop()
})
const orderRef = ref('')
const carrier = ref('')
const tracking = ref('')
const expectedOn = ref('')
const notes = reactive<Record<string, string>>({})
const error = ref('')
const fieldErrors = ref<Record<string, string>>({})
const blocked = ref<ProcurementItemDto[]>([])

const expectedLabel = computed(() => (expectedOn.value ? formatPlainDate(expectedOn.value) : ''))
const saving = computed(() => createShipment.isPending.value || orderItems.isPending.value)
const subject = computed(() =>
  props.items.length === 1 ? props.items[0]!.name : `${props.items.length} Artikel`,
)
/** Ohne Sendung bestellbar: nur Offenes, nichts schon Bestelltes oder Unterwegs. */
const markable = computed(() => orderable(props.items))
const skipped = computed(() => props.items.filter((item) => item.state !== 'OPEN'))
const shopName = computed(
  () => (shops.data.value ?? []).find((shop) => shop.id === shopId.value)?.name ?? null,
)

function subjectOf(items: readonly ProcurementItemDto[]): string {
  return items.length === 1 ? items[0]!.name : `${items.length} Artikel`
}

async function submit(): Promise<void> {
  error.value = ''
  fieldErrors.value = {}
  blocked.value = []
  if (track.value) await submitShipment()
  else await submitOrdered()
}

/**
 * Ohne Sendung: die offenen Artikel als bestellt markieren, mit Rückgängig.
 * Der Server ändert nur, was noch offen ist (inzwischen anderswo Besorgtes,
 * Unterwegs oder schon Bestelltes bleibt, wie es ist), und nennt das
 * Geänderte; nur darauf zielt das Rückgängig, und nur auf Bestellungen mit
 * genau diesem «seit» (`ifOrderedAt`): eine inzwischen anderswo neu gesetzte
 * Bestellung bleibt stehen. Ein Aufruf für alle: ganz oder gar nicht.
 */
async function submitOrdered(): Promise<void> {
  const itemIds = markable.value.map((item) => item.id)
  if (itemIds.length === 0) return
  try {
    const result = await orderItems.mutateAsync({
      itemIds,
      ordered: true,
      shopId: shopId.value,
    })
    const changedIds = result.changedItemIds
    if (changedIds.length === 0) {
      error.value =
        'Nichts mehr offen: Die Artikel sind inzwischen bestellt, besorgt oder unterwegs.'
      return
    }
    const changed = result.items.filter((item) => changedIds.includes(item.id))
    const where = shopName.value ? ` bei ${shopName.value}` : ''
    showNotice('Bestellt', `${subjectOf(changed)}${where} als bestellt markiert`, {
      label: 'Rückgängig',
      run: async () => {
        // Alle Geänderten tragen dasselbe «seit» (eine Transaktion); zur
        // Sicherheit je «seit» ein Aufruf.
        const bySince = new Map<string, string[]>()
        for (const item of changed) {
          if (!item.orderedAt) continue
          bySince.set(item.orderedAt, [...(bySince.get(item.orderedAt) ?? []), item.id])
        }
        for (const [since, ids] of bySince) {
          await orderItems.mutateAsync({ itemIds: ids, ordered: false, ifOrderedAt: since })
        }
      },
    })
    emit('ordered')
  } catch (cause) {
    const apiError = cause as { message?: string; fieldErrors?: Record<string, string> }
    error.value = apiError.message ?? 'Das liess sich nicht als bestellt markieren.'
    fieldErrors.value = apiError.fieldErrors ?? {}
  }
}

async function submitShipment(): Promise<void> {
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
    :subtitle="subject"
    testid="order-dialog"
    @close="emit('close')"
  >
    <form id="order-form" class="space-y-4" @submit.prevent="submit">
      <p class="text-sm text-muted-foreground" data-testid="order-explain">
        {{
          track
            ? 'Die Artikel bleiben als «unterwegs» auf der Liste, bis das Paket da ist.'
            : 'Die Artikel bleiben grau unter «Bestellt» auf der Liste. Sind sie da, hakst du sie ab; «Wieder offen» nimmt die Bestellung zurück. Mit Bestell- oder Sendungsnummer: das Paket als Sendung verfolgen.'
        }}
      </p>
      <p
        v-if="!track && skipped.length > 0"
        class="text-sm text-muted-foreground"
        data-testid="order-underway"
      >
        {{ subjectOf(skipped) }}
        {{ skipped.length === 1 ? 'ist' : 'sind' }} schon mit einem Paket unterwegs oder
        {{ skipped.length === 1 ? 'liegt' : 'liegen' }} bereit und
        {{ skipped.length === 1 ? 'bleibt' : 'bleiben' }} unverändert.
      </p>

      <label class="flex min-h-11 items-center gap-3 text-sm">
        <input v-model="track" type="checkbox" class="size-5" data-testid="order-track" />
        Paket als Sendung verfolgen
      </label>

      <FormField id="order-shop" label="Händler" :error="fieldErrors.shopId">
        <ShopSelect
          id="order-shop"
          v-model="shopId"
          :shops="shops.data.value ?? []"
          none-label="Kein Händler"
          new-kind="ONLINE"
          @update:model-value="shopTouched = true"
        />
      </FormField>

      <template v-if="track">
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
        <FormField
          id="order-tracking"
          label="Sendungsnummer oder Link"
          :error="fieldErrors.tracking"
        >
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
      </template>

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
        :loading="saving"
        :disabled="track ? blocked.length > 0 : markable.length === 0"
        data-testid="order-submit"
      >
        {{ track ? 'Sendung erfassen' : 'Als bestellt markieren' }}
      </Button>
    </template>
  </ProcurementDialogFrame>
</template>
