<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import { useItemTicks } from '@/composables/useItemTicks'
import { useProcurementDialogs } from '@/composables/useProcurementDialogs'
import { LIVE_RECONNECTED_EVENT } from '@/composables/useServerEvents'
import ItemDialog from './ItemDialog.vue'
import ShipmentDialog from './ShipmentDialog.vue'

/**
 * Der Wirt der Besorgen-Dialoge — einmal in der `AppShell`.
 *
 * Sendung und Artikel öffnen sich von überall (Liste, Heute, Kalender,
 * Benachrichtigung, Aufgabendialog) über `useProcurementDialogs`; gezeigt
 * werden sie nur hier. Der Schlüssel hängt am Objekt: wer aus einer Sendung
 * die nächste öffnet, bekommt ein frisches Formular statt des alten.
 *
 * Ausserdem schickt der Wirt die offline gesammelten Haken nach — beim
 * Einhängen, sobald das Netz zurück ist (`online`), nach jeder
 * Wiederverbindung des Live-Stroms und alle 30 s, solange etwas wartet. Er
 * lebt so lange wie die angemeldete Shell, also auch dann, wenn man den
 * Ladenmodus längst verlassen hat.
 */
const { shipmentId, itemId, shipmentDraft, itemDraft } = useProcurementDialogs()
const { pending, flush } = useItemTicks(null)

/*
 * Ein zweites «Neue Sendung» bei offenem Entwurf soll frisch beginnen:
 * `newShipment` legt jedes Mal ein neues Objekt an, daran hängt der Schlüssel.
 */
const draftKeys = new WeakMap<object, number>()
let draftCounter = 0
function draftKey(draft: object | null): string {
  if (!draft) return 'leer'
  let key = draftKeys.get(draft)
  if (key === undefined) {
    draftCounter += 1
    key = draftCounter
    draftKeys.set(draft, key)
  }
  return `neu-${key}`
}

const RETRY_MS = 30_000
let timer: ReturnType<typeof setInterval> | null = null

function flushNow(): void {
  void flush()
}

function closeShipment(): void {
  shipmentId.value = null
  shipmentDraft.value = null
}

function closeItem(): void {
  itemId.value = null
  itemDraft.value = null
}

onMounted(() => {
  flushNow()
  window.addEventListener('online', flushNow)
  window.addEventListener(LIVE_RECONNECTED_EVENT, flushNow)
  timer = setInterval(() => {
    if (pending.value.length > 0) flushNow()
  }, RETRY_MS)
})

onBeforeUnmount(() => {
  window.removeEventListener('online', flushNow)
  window.removeEventListener(LIVE_RECONNECTED_EVENT, flushNow)
  if (timer) clearInterval(timer)
})
</script>

<template>
  <ShipmentDialog
    v-if="shipmentId || shipmentDraft"
    :key="shipmentId ?? draftKey(shipmentDraft)"
    :shipment-id="shipmentId"
    :draft="shipmentDraft"
    @close="closeShipment"
  />
  <ItemDialog
    v-if="itemId || itemDraft"
    :key="itemId ?? draftKey(itemDraft)"
    :item-id="itemId"
    :draft="itemDraft"
    @close="closeItem"
  />
</template>
