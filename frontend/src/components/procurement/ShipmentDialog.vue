<script setup lang="ts">
import {
  DICTATION_FLAG_TEXTS,
  defaultShipmentTitle,
  type CreateShipmentRequest,
  type DictationShipmentKind,
  type DictationShipmentDraft,
  type ProcurementItemDto,
  type ShipmentActionResultDto,
  type ShipmentDto,
  type ShipmentEntryKind,
  type UpdateShipmentRequest,
} from '@planner/shared'
import { CalendarClock, ClipboardList, ExternalLink, Link2, Trash2, X } from 'lucide-vue-next'
import { computed, nextTick, reactive, ref, watch } from 'vue'
import {
  useCreateShipment,
  useDeleteShipment,
  useEvent,
  useProcurementItems,
  useRestoreFromTrash,
  useSetShipmentDone,
  useShipment,
  useShops,
  useTask,
  useUnplanErrand,
  useUnreadyShipment,
  useUpdateShipment,
} from '@/api/queries'
import EventDialog from '@/components/event/EventDialog.vue'
import FormField from '@/components/FormField.vue'
import TaskDialog from '@/components/task/TaskDialog.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { formatDeadline, formatTime } from '@/composables/useFormat'
import { showNotice } from '@/composables/useNotices'
import { openItem, type ShipmentDraft } from '@/composables/useProcurementDialogs'
import { useProcurementUndo } from '@/composables/useProcurementUndo'
import DeliveryWindowDialog from './DeliveryWindowDialog.vue'
import PlanErrandDialog from './PlanErrandDialog.vue'
import ProcurementDialogFrame from './ProcurementDialogFrame.vue'
import ReadyDialog from './ReadyDialog.vue'
import ReturnDialog from './ReturnDialog.vue'
import ShopSelect from './ShopSelect.vue'
import SplitDialog from './SplitDialog.vue'
import { errandNotice } from './errandNotice'
import {
  changeShipmentFormType,
  newShopNameOf,
  shipmentCanPlanTask,
  shipmentDraftToForm,
  shipmentForeignDates,
  shipmentFormToDraft,
  shipmentVisibleFields,
  type ShipmentDraftForm,
} from '@/lib/dictation-forms'
import {
  SHIPMENT_KIND_LABELS,
  SHIPMENT_STATE_LABELS,
  formatPlainDate,
  hasOpenTask,
  isHttpLink,
  shipmentDateLine,
} from './procurementFormat'

/**
 * Eine Sendung — anlegen (`newShipment`) oder ansehen und ändern
 * (`openShipment`).
 *
 * **Anlegen** beginnt mit der Art: Erwartet | Liegt bereit | Rücksendung |
 * Verschicken. Sie bestimmt Richtung und Felder; so entstehen auch «Paket
 * von Mami» und Geschenke ohne Händler.
 *
 * **Ändern** zeigt die Felder der Richtung und darunter die Handlungen, die
 * im jeweiligen Zustand Sinn ergeben — «Erhalten» bei einem erwarteten
 * Paket, «Abgeholt» bei einem bereitliegenden, «Zurückschicken …» bei einem
 * erhaltenen. Jede Handlung meldet sich mit «Rückgängig».
 */
const props = defineProps<{
  shipmentId: string | null
  draft: ShipmentDraft | null
  /**
   * Entwurfsmodus der Diktat-Prüfliste: Formular aus dem Entwurf, «In
   * Prüfliste übernehmen» statt Speichern, keine API-Aufrufe. Ohne
   * verknüpfte Artikel, Bestellnummer und Versanddienst; neue Läden heissen
   * `new:<Name>` und entstehen erst beim Übernehmen
   * (`docs/spec-diktat.md`, 5.7).
   */
  dictationDraft?: DictationShipmentDraft | null

  /** Eingebettet in «Neu erfassen» (`docs/spec-erfassen.md`, 7.1); geht an den Rahmen. */
  embedded?: boolean
}>()
const emit = defineEmits<{
  close: []
  /** Eine neue Sendung ist angelegt (vor `close`). */
  saved: []
  /** Entwurfsmodus: der geänderte Entwurf zurück an die Karte. */
  adopt: [DictationShipmentDraft]
}>()

const isEdit = computed(() => props.shipmentId !== null)
/** Entwurfsmodus: nie zugleich mit einer bestehenden Sendung. */
const draftMode = computed(() => Boolean(props.dictationDraft) && !isEdit.value)
const shipmentQuery = useShipment(() => props.shipmentId)
const shipment = computed<ShipmentDto | null>(() => shipmentQuery.data.value ?? null)
const shops = useShops()
const itemList = useProcurementItems({ acquiredLimit: 50 })

const createShipment = useCreateShipment()
const updateShipment = useUpdateShipment()
const deleteShipment = useDeleteShipment()
const restore = useRestoreFromTrash()
const setDone = useSetShipmentDone()
const unready = useUnreadyShipment()
const unplan = useUnplanErrand()
const { announceResult } = useProcurementUndo()

// ── Art (nur beim Anlegen) ───────────────────────────────────────────────────

const KINDS: ShipmentEntryKind[] = ['EXPECTED', 'READY', 'RETURN', 'SEND']

function kindOfDraft(draft: ShipmentDraft | null): ShipmentEntryKind {
  if (draft?.kind) return draft.kind
  if (draft?.direction === 'OUT') return draft.outKind === 'SEND' ? 'SEND' : 'RETURN'
  if (draft?.readyAt) return 'READY'
  return 'EXPECTED'
}

const kind = ref<ShipmentEntryKind>(kindOfDraft(props.draft))
const direction = computed(() =>
  isEdit.value
    ? (shipment.value?.direction ?? 'IN')
    : kind.value === 'RETURN' || kind.value === 'SEND'
      ? 'OUT'
      : 'IN',
)

// ── Formular ─────────────────────────────────────────────────────────────────

interface LinkedItem {
  itemId: string
  name: string
  quantityNote: string
}

const form = reactive({
  title: '',
  shopId: null as string | null,
  orderRef: '',
  carrier: '',
  tracking: '',
  expectedOn: '',
  pickupShopId: null as string | null,
  pickupUntil: '',
  sendBy: '',
  outKind: 'RETURN' as 'RETURN' | 'SEND',
  replaceNeeded: false,
  note: '',
  items: [] as LinkedItem[],
  planTask: true,
})
const error = ref('')
const fieldErrors = ref<Record<string, string>>({})

/*
 * Nach einer Handlung («Liegt bereit») ändert der Server Felder wie den
 * Abholort. Solange man nichts getippt hat, folgt das Formular ihm; danach
 * nicht mehr, sonst überschriebe eine Live-Änderung die eigene Eingabe.
 */
let syncing = false
const dirty = ref(false)
watch(
  form,
  () => {
    if (!syncing) dirty.value = true
  },
  { deep: true, flush: 'sync' },
)

function itemName(itemId: string): string {
  return (
    itemList.data.value?.items.find((item) => item.id === itemId)?.name ??
    shipment.value?.items.find((item) => item.itemId === itemId)?.name ??
    'Artikel'
  )
}

function fillFromShipment(s: ShipmentDto): void {
  syncing = true
  Object.assign(form, {
    title: s.title,
    shopId: s.shopId,
    orderRef: s.orderRef ?? '',
    carrier: s.carrier ?? '',
    tracking: s.tracking ?? '',
    expectedOn: s.expectedOn ?? '',
    pickupShopId: s.pickupShopId,
    pickupUntil: s.pickupUntil ?? '',
    sendBy: s.sendBy ?? '',
    outKind: s.outKind ?? 'RETURN',
    replaceNeeded: s.replaceNeeded,
    note: s.note ?? '',
    items: s.items.map((item) => ({
      itemId: item.itemId,
      name: item.name,
      quantityNote: item.quantityNote ?? '',
    })),
  })
  syncing = false
  dirty.value = false
}

function fillFromDraft(draft: ShipmentDraft): void {
  syncing = true
  Object.assign(form, {
    title: draft.title ?? '',
    shopId: draft.shopId ?? null,
    orderRef: draft.orderRef ?? '',
    carrier: draft.carrier ?? '',
    tracking: draft.tracking ?? '',
    expectedOn: draft.expectedOn ?? '',
    pickupShopId: draft.pickupShopId ?? null,
    pickupUntil: draft.pickupUntil ?? '',
    sendBy: draft.sendBy ?? '',
    replaceNeeded: draft.replaceNeeded ?? false,
    note: draft.note ?? '',
    items: (draft.items ?? []).map((item) => ({
      itemId: item.itemId,
      name: itemName(item.itemId),
      quantityNote: item.quantityNote ?? '',
    })),
    planTask: draft.planTask ?? true,
  })
  syncing = false
}

if (props.draft) fillFromDraft(props.draft)

// Kam der Entwurf vor der Artikelliste, stehen dort noch Platzhalter.
watch(
  () => itemList.data.value,
  () => {
    for (const item of form.items) {
      if (item.name === 'Artikel') item.name = itemName(item.itemId)
    }
  },
)

watch(
  () => shipment.value?.updatedAt,
  () => {
    if (shipment.value && (!dirty.value || form.title === '')) fillFromShipment(shipment.value)
  },
  { immediate: true },
)

// ── Entwurfsmodus (Diktat-Prüfliste) ─────────────────────────────────────────

/**
 * Eigenes Formular: der Entwurf kennt die Art auch leer («Sendungsart
 * wählen»), Läden als Werte der Auswahl und alle drei Datumsfelder. Ein
 * Wechsel der Art nimmt das Datum mit (`changeShipmentFormType`).
 */
const draftForm = ref<ShipmentDraftForm | null>(
  props.dictationDraft && props.shipmentId === null
    ? shipmentDraftToForm(props.dictationDraft)
    : null,
)
const draftVisible = computed(() =>
  draftForm.value ? shipmentVisibleFields(draftForm.value) : null,
)
const draftForeign = computed(() => (draftForm.value ? shipmentForeignDates(draftForm.value) : []))
const draftDirection = computed(() =>
  draftForm.value?.shipmentType === 'RETURN' || draftForm.value?.shipmentType === 'SEND'
    ? 'OUT'
    : 'IN',
)

function setDraftType(type: DictationShipmentKind): void {
  if (draftForm.value) draftForm.value = changeShipmentFormType(draftForm.value, type)
}

/** Fehler eines Datumsfelds; ein Datum, das nicht zur Art passt, wird genannt. */
function draftDateError(field: 'expectedOn' | 'pickupUntil' | 'sendBy'): string | undefined {
  if (fieldErrors.value[field]) return fieldErrors.value[field]
  return draftForeign.value.includes(field)
    ? DICTATION_FLAG_TEXTS.WRONG_FOR_SHIPMENT_TYPE
    : undefined
}

const draftTitlePlaceholder = computed(() => {
  const current = draftForm.value
  if (!current) return ''
  return defaultShipmentTitle({
    direction: draftDirection.value,
    outKind:
      draftDirection.value === 'OUT' ? (current.shipmentType === 'SEND' ? 'SEND' : 'RETURN') : null,
    shopName: shopName(current.shopId) ?? newShopNameOf(current.shopId),
    itemNames: [],
  })
})

/**
 * Entwurfsmodus: der geänderte Entwurf geht an die Karte zurück, gespeichert
 * wird nichts. `fragment`, Marken, Hinweise und Duplikat bleiben; neu
 * bewertet wird in der Karte (`applyDraftEdit`).
 */
function adoptDraft(): void {
  const previous = props.dictationDraft
  if (!previous || !draftForm.value) return
  const result = shipmentFormToDraft(draftForm.value, previous)
  if (!result.ok) {
    fieldErrors.value = result.fieldErrors
    return
  }
  emit('adopt', result.draft)
  emit('close')
}

// ── Artikel ──────────────────────────────────────────────────────────────────

/*
 * Artikel sind freiwillig (seit 22.12.2026): Eine Sendung muss nicht zu
 * einer Besorgung gehören. Der Abschnitt steht deshalb zuunterst und ist
 * zu, solange keiner verknüpft ist; «Artikel verknüpfen» klappt ihn auf.
 * Verknüpfte Artikel zeigt er immer.
 */
const itemsOpen = ref(false)
const showItems = computed(() => form.items.length > 0 || itemsOpen.value)

/** Aufklappen und gleich in die Auswahl der Artikel. */
async function openItems(): Promise<void> {
  itemsOpen.value = true
  await nextTick()
  document.getElementById('shipment-add-item')?.focus()
}

/** IN nimmt offene Artikel (bestellt), OUT besorgte (zurück oder verschenkt). */
const candidates = computed<ProcurementItemDto[]>(() => {
  const linked = new Set(form.items.map((item) => item.itemId))
  return (itemList.data.value?.items ?? []).filter(
    (item) =>
      !linked.has(item.id) &&
      (direction.value === 'IN' ? item.acquiredAt === null : item.acquiredAt !== null),
  )
})
const picking = ref('')

function addItem(): void {
  const item = candidates.value.find((candidate) => candidate.id === picking.value)
  if (!item) return
  form.items = [...form.items, { itemId: item.id, name: item.name, quantityNote: '' }]
  picking.value = ''
}

function removeItem(itemId: string): void {
  form.items = form.items.filter((item) => item.itemId !== itemId)
}

// ── Anlegen ──────────────────────────────────────────────────────────────────

const shopName = (id: string | null) =>
  id ? ((shops.data.value ?? []).find((shop) => shop.id === id)?.name ?? null) : null

const titlePlaceholder = computed(() =>
  defaultShipmentTitle({
    direction: direction.value,
    outKind: direction.value === 'OUT' ? (kind.value === 'SEND' ? 'SEND' : 'RETURN') : null,
    shopName: shopName(form.shopId),
    itemNames: form.items.map((item) => item.name),
  }),
)

/** «Abholen einplanen» bzw. «Abgeben einplanen» — bei «Liegt bereit» und OUT mit Ort. */
const showPlanToggle = computed(
  () => kind.value === 'READY' || (direction.value === 'OUT' && form.pickupShopId !== null),
)

function nullable(text: string): string | null {
  return text.trim() || null
}

function createBody(): CreateShipmentRequest {
  const items = form.items.map((item) => ({
    itemId: item.itemId,
    quantityNote: nullable(item.quantityNote),
  }))
  const base = {
    ...(form.title.trim() ? { title: form.title.trim() } : {}),
    note: nullable(form.note),
    items,
  }
  switch (kind.value) {
    case 'EXPECTED':
      return {
        direction: 'IN',
        ...base,
        shopId: form.shopId,
        orderRef: nullable(form.orderRef),
        carrier: nullable(form.carrier),
        tracking: nullable(form.tracking),
        expectedOn: form.expectedOn || null,
      }
    case 'READY':
      return {
        direction: 'IN',
        ...base,
        shopId: form.shopId,
        orderRef: nullable(form.orderRef),
        carrier: nullable(form.carrier),
        tracking: nullable(form.tracking),
        pickupShopId: form.pickupShopId,
        pickupUntil: form.pickupUntil || null,
        readyAt: new Date().toISOString(),
        planTask: form.planTask,
      }
    case 'RETURN':
      return {
        direction: 'OUT',
        outKind: 'RETURN',
        ...base,
        shopId: form.shopId,
        orderRef: nullable(form.orderRef),
        carrier: nullable(form.carrier),
        tracking: nullable(form.tracking),
        pickupShopId: form.pickupShopId,
        sendBy: form.sendBy || null,
        replaceNeeded: form.replaceNeeded,
        planTask: form.pickupShopId !== null && form.planTask,
      }
    case 'SEND':
      return {
        direction: 'OUT',
        outKind: 'SEND',
        ...base,
        carrier: nullable(form.carrier),
        tracking: nullable(form.tracking),
        pickupShopId: form.pickupShopId,
        sendBy: form.sendBy || null,
        planTask: form.pickupShopId !== null && form.planTask,
      }
  }
}

// ── Ändern ───────────────────────────────────────────────────────────────────

function updateBody(s: ShipmentDto): UpdateShipmentRequest {
  const body: UpdateShipmentRequest = {}
  const text = (value: string, current: string | null, key: keyof UpdateShipmentRequest) => {
    const next = nullable(value)
    if (next !== current) (body as Record<string, unknown>)[key] = next
  }
  if (form.title.trim() && form.title.trim() !== s.title) body.title = form.title.trim()
  if (form.shopId !== s.shopId) body.shopId = form.shopId
  text(form.orderRef, s.orderRef, 'orderRef')
  text(form.carrier, s.carrier, 'carrier')
  text(form.tracking, s.tracking, 'tracking')
  text(form.note, s.note, 'note')
  if (form.pickupShopId !== s.pickupShopId) body.pickupShopId = form.pickupShopId
  if (s.direction === 'IN') {
    if (!s.event && (form.expectedOn || null) !== s.expectedOn) {
      body.expectedOn = form.expectedOn || null
    }
    if ((form.pickupUntil || null) !== s.pickupUntil) body.pickupUntil = form.pickupUntil || null
  } else {
    if ((form.sendBy || null) !== s.sendBy) body.sendBy = form.sendBy || null
    if (form.outKind !== s.outKind) body.outKind = form.outKind
    if (form.outKind === 'RETURN' && form.replaceNeeded !== s.replaceNeeded) {
      body.replaceNeeded = form.replaceNeeded
    }
  }
  const before = s.items.map((item) => `${item.itemId}:${item.quantityNote ?? ''}`).join('|')
  const after = form.items.map((item) => `${item.itemId}:${item.quantityNote.trim()}`).join('|')
  if (before !== after) {
    body.items = form.items.map((item) => ({
      itemId: item.itemId,
      quantityNote: nullable(item.quantityNote),
    }))
  }
  return body
}

const saving = computed(() => createShipment.isPending.value || updateShipment.isPending.value)

/**
 * Für das Fenster «Neu erfassen»: der getippte Titel geht beim Wechsel der
 * Art mit; während des Speicherns ist der Umschalter gesperrt.
 */
defineExpose({
  entryTitle: (): string => form.title,
  isSaving: (): boolean => saving.value,
})

async function save(): Promise<void> {
  error.value = ''
  fieldErrors.value = {}
  if (draftMode.value) {
    adoptDraft()
    return
  }
  try {
    if (!isEdit.value) {
      const result = await createShipment.mutateAsync(createBody())
      announceResult('Sendung angelegt', errandNotice(result, result.shipment.title), result)
      emit('saved')
      emit('close')
      return
    }
    const current = shipment.value
    if (!current) return
    const body = updateBody(current)
    if (Object.keys(body).length > 0) await updateShipment.mutateAsync({ id: current.id, body })
    emit('close')
  } catch (cause) {
    const apiError = cause as { message?: string; fieldErrors?: Record<string, string> }
    error.value = apiError.message ?? 'Speichern fehlgeschlagen.'
    fieldErrors.value = apiError.fieldErrors ?? {}
  }
}

// ── Handlungen ───────────────────────────────────────────────────────────────

type SubDialog = 'ready' | 'window' | 'split' | 'return' | 'errand' | null
const sub = ref<SubDialog>(null)
const busy = ref(false)

async function act(
  run: () => Promise<ShipmentActionResultDto>,
  title: string,
  body: (result: ShipmentActionResultDto) => string,
): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const result = await run()
    announceResult(title, body(result), result)
    dirty.value = false
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Das hat nicht geklappt.'
  } finally {
    busy.value = false
  }
}

function itemsLine(result: ShipmentActionResultDto, verb: string): string {
  const count = result.changedItemIds.length
  if (count === 0) return result.shipment.title
  return `${result.shipment.title} · ${count === 1 ? '1 Artikel' : `${count} Artikel`} ${verb}`
}

function markDone(done: boolean): void {
  const s = shipment.value
  if (!s) return
  const labels =
    s.direction === 'IN'
      ? s.state === 'READY'
        ? ['Abgeholt', 'Nicht abgeholt']
        : ['Erhalten', 'Nicht erhalten']
      : ['Abgegeben', 'Nicht abgegeben']
  void act(
    () => setDone.mutateAsync({ id: s.id, body: { done } }),
    done ? labels[0]! : labels[1]!,
    (result) => (done ? itemsLine(result, 'besorgt') : itemsLine(result, 'wieder offen')),
  )
}

function markUnready(): void {
  const s = shipment.value
  if (!s) return
  void act(
    () => unready.mutateAsync({ id: s.id }),
    'Doch nicht bereit',
    (result) => result.shipment.title,
  )
}

function unplanErrand(): void {
  const s = shipment.value
  if (!s) return
  void act(
    () => unplan.mutateAsync({ id: s.id }),
    'Nicht mehr eingeplant',
    (result) => result.shipment.title,
  )
}

function onSubDone(): void {
  sub.value = null
  dirty.value = false
}

async function remove(): Promise<void> {
  const s = shipment.value
  if (!s || !window.confirm(`«${s.title}» löschen?`)) return
  try {
    await deleteShipment.mutateAsync(s.id)
    showNotice('Sendung gelöscht', s.title, {
      label: 'Rückgängig',
      run: async () => {
        await restore.mutateAsync({ entityType: 'shipments', entityId: s.id })
      },
    })
    emit('close')
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Löschen fehlgeschlagen.'
  }
}

const openTask = computed(() => (shipment.value ? hasOpenTask(shipment.value) : false))

// ── Verknüpfte Aufgabe und Termin ────────────────────────────────────────────

const taskId = ref<string | null>(null)
const eventId = ref<string | null>(null)
const linkedTask = useTask(taskId)
const linkedEvent = useEvent(eventId)

const eventLine = computed(() => {
  const event = shipment.value?.event
  if (!event) return null
  if (event.isAllDay) return 'ganztägig'
  return `${formatTime(event.startsAt)}–${formatTime(event.endsAt)}${
    event.status === 'PROVISIONAL' ? ' · vorläufig' : ''
  }`
})

const SELECT =
  'flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm max-md:h-11 max-md:text-base'

const title = computed(() => {
  if (draftMode.value) return 'Sendung aus der Prüfliste'
  if (!isEdit.value) return 'Neue Sendung'
  return shipment.value?.title ?? 'Sendung'
})
const subtitle = computed(() => {
  const fragment = draftMode.value ? props.dictationDraft?.fragment : null
  if (fragment) return `‹${fragment}›`
  const s = shipment.value
  if (!s) return undefined
  const line = shipmentDateLine(s)
  return [SHIPMENT_STATE_LABELS[s.state], line].filter(Boolean).join(' · ')
})
</script>

<template>
  <ProcurementDialogFrame
    :title="title"
    :subtitle="subtitle"
    testid="shipment-dialog"
    :blocked="Boolean(taskId || eventId)"
    :embedded="embedded"
    @close="emit('close')"
  >
    <p v-if="isEdit && shipmentQuery.isError.value" class="text-sm text-destructive">
      Diese Sendung gibt es nicht mehr.
    </p>
    <p v-else-if="isEdit && !shipment" class="text-sm text-muted-foreground">Lädt …</p>

    <!-- Entwurfsmodus: nur, was ein Sendungs-Entwurf trägt. -->
    <div
      v-else-if="draftMode && draftForm && draftVisible"
      class="space-y-5"
      data-testid="shipment-draft"
    >
      <div
        class="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 sm:grid-cols-4"
        role="radiogroup"
        aria-label="Art der Sendung"
      >
        <button
          v-for="choice in KINDS"
          :key="choice"
          type="button"
          role="radio"
          class="h-11 rounded-md text-sm sm:h-9"
          :class="
            draftForm.shipmentType === choice
              ? 'bg-background font-medium shadow-sm'
              : 'text-muted-foreground'
          "
          :aria-checked="draftForm.shipmentType === choice"
          :data-testid="`shipment-kind-${choice}`"
          @click="setDraftType(choice)"
        >
          {{ SHIPMENT_KIND_LABELS[choice] }}
        </button>
      </div>
      <p
        v-if="draftForm.shipmentType === null"
        class="text-sm font-medium text-destructive"
        data-testid="shipment-type-missing"
      >
        ! {{ DICTATION_FLAG_TEXTS.SHIPMENT_TYPE_MISSING }}
      </p>

      <form id="shipment-form" class="space-y-4" @submit.prevent="save">
        <FormField id="shipment-title" label="Titel" :error="fieldErrors.title">
          <Input
            id="shipment-title"
            v-model="draftForm.title"
            :placeholder="draftTitlePlaceholder"
            :invalid="Boolean(fieldErrors.title)"
          />
        </FormField>

        <FormField
          v-if="draftVisible.merchant"
          id="shipment-shop"
          label="Händler"
          :error="fieldErrors.shopId"
        >
          <ShopSelect
            id="shipment-shop"
            v-model="draftForm.shopId"
            :shops="shops.data.value ?? []"
            none-label="Kein Händler"
            draft-mode
          />
        </FormField>

        <FormField id="shipment-tracking" label="Sendungsnummer" :error="fieldErrors.tracking">
          <Input id="shipment-tracking" v-model="draftForm.tracking" autocomplete="off" />
        </FormField>

        <FormField
          v-if="draftVisible.expectedOn"
          id="shipment-expected"
          label="Erwartet am"
          hint="optional"
          :error="draftDateError('expectedOn')"
        >
          <Input id="shipment-expected" v-model="draftForm.expectedOn" type="date" />
        </FormField>

        <div class="grid gap-3 sm:grid-cols-2">
          <FormField
            v-if="draftVisible.place"
            id="shipment-place"
            :label="draftDirection === 'OUT' ? 'Abgeben bei' : 'Abholen bei'"
            :error="fieldErrors.pickupShopId"
          >
            <ShopSelect
              id="shipment-place"
              v-model="draftForm.pickupShopId"
              store-only
              :shops="shops.data.value ?? []"
              none-label="Ort offen"
              draft-mode
            />
          </FormField>
          <FormField
            v-if="draftVisible.pickupUntil"
            id="shipment-until"
            label="Abholen bis"
            hint="optional"
            :error="draftDateError('pickupUntil')"
          >
            <Input id="shipment-until" v-model="draftForm.pickupUntil" type="date" />
          </FormField>
          <FormField
            v-if="draftVisible.sendBy"
            id="shipment-sendby"
            label="Aufgeben bis"
            hint="optional"
            :error="draftDateError('sendBy')"
          >
            <Input id="shipment-sendby" v-model="draftForm.sendBy" type="date" />
          </FormField>
        </div>

        <label
          v-if="shipmentCanPlanTask(draftForm)"
          class="flex min-h-11 items-center gap-3 text-sm"
        >
          <input v-model="draftForm.planTask" type="checkbox" class="size-5" />
          {{ draftDirection === 'IN' ? 'Abholen einplanen' : 'Abgeben einplanen' }}
        </label>

        <FormField id="shipment-note" label="Notiz" :error="fieldErrors.note">
          <textarea
            id="shipment-note"
            v-model="draftForm.note"
            rows="2"
            class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm max-md:text-base"
          />
        </FormField>
      </form>
    </div>

    <div v-else class="space-y-5">
      <!-- Handlungen je Zustand (nur beim Ändern) -->
      <section v-if="shipment" class="space-y-2" aria-label="Handlungen">
        <p
          v-if="shipment.isLate"
          class="text-sm font-medium text-destructive"
          data-testid="shipment-late"
        >
          {{
            shipment.state === 'OVERDUE'
              ? 'Überfällig — beim Händler nachfragen?'
              : 'Die Frist ist verpasst.'
          }}
        </p>
        <div class="flex flex-wrap gap-2" data-testid="shipment-actions">
          <template v-if="shipment.state === 'EXPECTED' || shipment.state === 'OVERDUE'">
            <Button size="sm" :loading="busy" @click="markDone(true)">Erhalten</Button>
            <Button size="sm" variant="outline" @click="sub = 'ready'">Liegt bereit …</Button>
            <Button size="sm" variant="outline" @click="sub = 'window'">Lieferfenster …</Button>
            <Button size="sm" variant="outline" @click="sub = 'split'">Aufteilen …</Button>
          </template>
          <template v-else-if="shipment.state === 'READY'">
            <Button size="sm" :loading="busy" @click="markDone(true)">Abgeholt</Button>
            <Button size="sm" variant="outline" :disabled="busy" @click="markUnready">
              Doch nicht bereit
            </Button>
            <Button v-if="!openTask" size="sm" variant="outline" @click="sub = 'errand'">
              Abholen einplanen …
            </Button>
          </template>
          <template v-else-if="shipment.state === 'TO_SEND'">
            <Button size="sm" :loading="busy" @click="markDone(true)">Abgegeben</Button>
            <Button v-if="!openTask" size="sm" variant="outline" @click="sub = 'errand'">
              Abgeben einplanen …
            </Button>
            <Button
              v-else-if="shipment.taskGenerated"
              size="sm"
              variant="outline"
              :disabled="busy"
              @click="unplanErrand"
            >
              Nicht mehr einplanen
            </Button>
          </template>
          <template v-else-if="shipment.direction === 'IN'">
            <Button size="sm" variant="outline" @click="sub = 'return'">Zurückschicken …</Button>
            <Button size="sm" variant="ghost" :disabled="busy" @click="markDone(false)">
              Nicht erhalten
            </Button>
          </template>
          <template v-else>
            <Button size="sm" variant="ghost" :disabled="busy" @click="markDone(false)">
              Nicht abgegeben
            </Button>
          </template>
        </div>

        <div class="space-y-1">
          <button
            v-if="shipment.task"
            type="button"
            class="flex min-h-11 w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-accent"
            data-testid="shipment-task-link"
            @click="taskId = shipment.task.id"
          >
            <ClipboardList class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate">{{ shipment.task.title }}</span>
            <span class="text-xs text-muted-foreground">
              <template v-if="shipment.task.latestEndAt">
                bis {{ formatDeadline(shipment.task.latestEndAt) }}
              </template>
              <template v-if="!openTask"> · erledigt</template>
            </span>
          </button>
          <button
            v-if="shipment.event"
            type="button"
            class="flex min-h-11 w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-accent"
            data-testid="shipment-event-link"
            @click="eventId = shipment.event.id"
          >
            <CalendarClock class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate">
              Lieferfenster
              <template v-if="shipment.date">{{ formatPlainDate(shipment.date) }}</template>
            </span>
            <span class="text-xs text-muted-foreground">{{ eventLine }}</span>
          </button>
        </div>
      </section>

      <!-- Art (nur beim Anlegen) -->
      <div
        v-if="!isEdit"
        class="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 sm:grid-cols-4"
        role="radiogroup"
        aria-label="Art der Sendung"
      >
        <button
          v-for="choice in KINDS"
          :key="choice"
          type="button"
          role="radio"
          class="h-11 rounded-md text-sm sm:h-9"
          :class="kind === choice ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground'"
          :aria-checked="kind === choice"
          :data-testid="`shipment-kind-${choice}`"
          @click="kind = choice"
        >
          {{ SHIPMENT_KIND_LABELS[choice] }}
        </button>
      </div>

      <form id="shipment-form" class="space-y-4" @submit.prevent="save">
        <FormField id="shipment-title" label="Titel" :error="fieldErrors.title">
          <!-- Im Fenster «Neu erfassen» wie Aufgabe und Termin: Fokus in den Titel. -->
          <Input
            id="shipment-title"
            v-model="form.title"
            :autofocus="embedded && !isEdit"
            :placeholder="titlePlaceholder"
            :invalid="Boolean(fieldErrors.title)"
          />
        </FormField>

        <!-- Händler: nicht beim Verschicken (Geschenk), sonst ja -->
        <FormField
          v-if="isEdit || kind !== 'SEND'"
          id="shipment-shop"
          label="Händler"
          :error="fieldErrors.shopId"
        >
          <ShopSelect
            id="shipment-shop"
            v-model="form.shopId"
            :shops="shops.data.value ?? []"
            none-label="Kein Händler"
            new-kind="ONLINE"
          />
        </FormField>

        <div class="grid gap-3 sm:grid-cols-2">
          <FormField
            v-if="isEdit || kind !== 'SEND'"
            id="shipment-ref"
            label="Bestellnummer"
            :error="fieldErrors.orderRef"
          >
            <Input id="shipment-ref" v-model="form.orderRef" />
          </FormField>
          <FormField id="shipment-carrier" label="Versanddienst" :error="fieldErrors.carrier">
            <Input id="shipment-carrier" v-model="form.carrier" placeholder="Post, DHL …" />
          </FormField>
        </div>
        <FormField id="shipment-tracking" label="Sendungsnummer" :error="fieldErrors.tracking">
          <div class="flex items-center gap-1">
            <Input id="shipment-tracking" v-model="form.tracking" autocomplete="off" />
            <a
              v-if="isHttpLink(form.tracking)"
              :href="form.tracking.trim()"
              target="_blank"
              rel="noopener noreferrer"
              class="flex size-10 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent max-md:size-11"
              aria-label="Sendungsverfolgung öffnen"
            >
              <ExternalLink class="size-4" aria-hidden="true" />
            </a>
          </div>
        </FormField>

        <!-- Eingehend -->
        <template v-if="direction === 'IN'">
          <FormField
            v-if="(isEdit && !shipment?.event) || (!isEdit && kind === 'EXPECTED')"
            id="shipment-expected"
            label="Erwartet am"
            hint="optional"
            :error="fieldErrors.expectedOn"
          >
            <Input id="shipment-expected" v-model="form.expectedOn" type="date" />
          </FormField>
          <div
            v-if="
              (isEdit && shipment?.state !== 'EXPECTED' && shipment?.state !== 'OVERDUE') ||
              (!isEdit && kind === 'READY')
            "
            class="grid gap-3 sm:grid-cols-2"
          >
            <FormField id="shipment-place" label="Abholen bei" :error="fieldErrors.pickupShopId">
              <ShopSelect
                id="shipment-place"
                v-model="form.pickupShopId"
                store-only
                :shops="shops.data.value ?? []"
                none-label="Ort offen"
              />
            </FormField>
            <FormField
              id="shipment-until"
              label="Abholen bis"
              hint="optional"
              :error="fieldErrors.pickupUntil"
            >
              <Input id="shipment-until" v-model="form.pickupUntil" type="date" />
            </FormField>
          </div>
        </template>

        <!-- Ausgehend -->
        <template v-else>
          <FormField v-if="isEdit" id="shipment-outkind" label="Art">
            <select id="shipment-outkind" v-model="form.outKind" :class="SELECT">
              <option value="RETURN">Rücksendung</option>
              <option value="SEND">Verschicken</option>
            </select>
          </FormField>
          <div class="grid gap-3 sm:grid-cols-2">
            <FormField id="shipment-dropoff" label="Abgeben bei" :error="fieldErrors.pickupShopId">
              <ShopSelect
                id="shipment-dropoff"
                v-model="form.pickupShopId"
                store-only
                :shops="shops.data.value ?? []"
                none-label="Ort offen"
              />
            </FormField>
            <FormField
              id="shipment-sendby"
              label="Aufgeben bis"
              hint="optional"
              :error="fieldErrors.sendBy"
            >
              <Input id="shipment-sendby" v-model="form.sendBy" type="date" />
            </FormField>
          </div>
          <label
            v-if="isEdit ? form.outKind === 'RETURN' : kind === 'RETURN'"
            class="flex min-h-11 items-center gap-3 text-sm"
          >
            <input v-model="form.replaceNeeded" type="checkbox" class="size-5" />
            Ersatz nötig
          </label>
        </template>

        <label v-if="!isEdit && showPlanToggle" class="flex min-h-11 items-center gap-3 text-sm">
          <input v-model="form.planTask" type="checkbox" class="size-5" />
          {{ direction === 'IN' ? 'Abholen einplanen' : 'Abgeben einplanen' }}
        </label>

        <FormField id="shipment-note" label="Notiz" :error="fieldErrors.note">
          <textarea
            id="shipment-note"
            v-model="form.note"
            rows="2"
            class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm max-md:text-base"
          />
        </FormField>

        <!-- Artikel: freiwillig. Ganz unten und zu, solange keiner verknüpft
             ist; «Artikel verknüpfen» klappt die Auswahl auf. -->
        <button
          v-if="!showItems && candidates.length > 0"
          type="button"
          class="flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
          :aria-expanded="false"
          data-testid="shipment-link-items"
          @click="openItems"
        >
          <Link2 class="size-4" aria-hidden="true" />
          Artikel verknüpfen
        </button>
        <section
          v-if="showItems"
          id="shipment-items"
          class="space-y-2"
          aria-labelledby="shipment-items-title"
          data-testid="shipment-items"
        >
          <h3 id="shipment-items-title" class="text-sm font-medium">
            Artikel <span class="font-normal text-muted-foreground">(optional)</span>
          </h3>
          <ul v-if="form.items.length > 0" class="space-y-1">
            <li
              v-for="item in form.items"
              :key="item.itemId"
              class="flex items-center gap-2 rounded-md border px-2 py-1"
            >
              <button
                type="button"
                class="min-h-10 min-w-0 flex-1 truncate text-left text-sm hover:underline"
                @click="openItem(item.itemId)"
              >
                {{ item.name }}
              </button>
              <Input
                v-model="item.quantityNote"
                class="w-28"
                placeholder="Menge"
                :aria-label="`Menge von ${item.name}`"
              />
              <Button
                variant="ghost"
                size="icon"
                :aria-label="`${item.name} entfernen`"
                @click="removeItem(item.itemId)"
              >
                <X class="size-4" aria-hidden="true" />
              </Button>
            </li>
          </ul>
          <div v-if="candidates.length > 0" class="flex gap-2">
            <label for="shipment-add-item" class="sr-only">Artikel hinzufügen</label>
            <select
              id="shipment-add-item"
              v-model="picking"
              :class="SELECT"
              class="min-w-0 flex-1"
              @change="addItem"
            >
              <option value="">
                {{
                  direction === 'IN'
                    ? 'Offenen Artikel hinzufügen …'
                    : 'Besorgten Artikel hinzufügen …'
                }}
              </option>
              <option v-for="item in candidates" :key="item.id" :value="item.id">
                {{ item.name }}{{ item.quantity ? ` (${item.quantity})` : '' }}
              </option>
            </select>
          </div>
        </section>

        <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
      </form>
    </div>

    <template #footer>
      <Button
        v-if="isEdit && shipment"
        variant="ghost"
        class="mr-auto text-destructive"
        :loading="deleteShipment.isPending.value"
        @click="remove"
      >
        <Trash2 class="size-4" aria-hidden="true" />
        Löschen
      </Button>
      <Button variant="ghost" @click="emit('close')">Abbrechen</Button>
      <Button
        type="submit"
        form="shipment-form"
        :loading="!draftMode && saving"
        :disabled="isEdit && !shipment"
      >
        {{ draftMode ? 'In Prüfliste übernehmen' : isEdit ? 'Speichern' : 'Anlegen' }}
      </Button>
    </template>
  </ProcurementDialogFrame>

  <template v-if="shipment">
    <ReadyDialog
      v-if="sub === 'ready'"
      :shipment="shipment"
      @close="sub = null"
      @done="onSubDone"
    />
    <DeliveryWindowDialog
      v-if="sub === 'window'"
      :shipment="shipment"
      @close="sub = null"
      @done="onSubDone"
    />
    <SplitDialog
      v-if="sub === 'split'"
      :shipment="shipment"
      @close="sub = null"
      @done="onSubDone"
    />
    <ReturnDialog
      v-if="sub === 'return'"
      :shipment="shipment"
      @close="sub = null"
      @done="onSubDone"
    />
    <PlanErrandDialog
      v-if="sub === 'errand'"
      :shipment="shipment"
      @close="sub = null"
      @done="onSubDone"
    />
  </template>

  <TaskDialog
    :open="Boolean(taskId && linkedTask.data.value)"
    :task="linkedTask.data.value ?? null"
    @close="taskId = null"
  />
  <EventDialog
    :open="Boolean(eventId && linkedEvent.data.value)"
    :event="linkedEvent.data.value ?? null"
    @close="eventId = null"
  />
</template>
