<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import EventDialog from '@/components/event/EventDialog.vue'
import ItemDialog from '@/components/procurement/ItemDialog.vue'
import ShipmentDialog from '@/components/procurement/ShipmentDialog.vue'
import TaskDialog from '@/components/task/TaskDialog.vue'
import { topModalDialog } from '@/composables/useModalFocus'
import { rememberKind } from '@/composables/useNewEntry'
import {
  dialogInputsFor,
  type DialogInputs,
  type NewEntryContext,
  type NewEntryKind,
} from '@/lib/new-entry'
import NewEntryKindPicker from './NewEntryKindPicker.vue'

/**
 * Das Fenster «Neu erfassen» (`docs/spec-plus-neu.md`, 4.2).
 *
 * Kein eigener Rahmen: Es zeigt genau einen der vier bestehenden Dialoge im
 * Anlegemodus und setzt den Art-Umschalter in dessen Slot `kopf`. Beim
 * Wechsel der Art wird der eine Dialog aus- und der andere eingehängt; der
 * getippte Titel geht mit, der Kontext der Ansicht ebenso. Fokusfalle,
 * Vollbild auf dem Telefon und Speichern kommen unverändert aus dem
 * jeweiligen Dialog. Angelegt wird nur durch dessen Speichern.
 *
 * Escape schliesst in allen vier Arten: Besorgung und Sendung über ihren
 * Rahmen, Aufgabe und Termin über den Griff hier (Aufgabe und Termin haben
 * selbst keinen).
 *
 * Fokus beim Wechsel: Der alte Dialog gibt ihn beim Aushängen an «+ Neu»
 * zurück, der neue merkt sich diesen als Rückkehrziel. Danach geht er nach
 * Enter oder Leertaste auf den gewählten Reiter; nach einem Klick bleibt er,
 * wo der neue Dialog ihn hinsetzt (Titel mit Maus oder Trackpad), damit man
 * gleich weitertippen kann.
 */
const props = defineProps<{
  initialKind: NewEntryKind
  context: NewEntryContext
}>()
const emit = defineEmits<{ close: [] }>()

/*
 * Die Eingaben nur beim Öffnen und beim Wechsel neu bauen, nie im Template:
 * ein neues `prefill` bei jedem Rendern setzte den Termin mitten im Tippen
 * zurück.
 */
const inputs = shallowRef<DialogInputs>(dialogInputsFor(props.initialKind, props.context, ''))

/** Der eingehängte Dialog; alle vier geben Titel und Speicherzustand heraus. */
const dialogRef = ref<{ entryTitle: () => string; isSaving: () => boolean } | null>(null)
const pickerRef = ref<{ focusSelected: () => void; element: HTMLElement | null } | null>(null)

/** Während des Speicherns ist kein Wechsel möglich (sonst ginge «gespeichert» verloren). */
const saving = computed(() => dialogRef.value?.isSaving() ?? false)

async function switchTo(next: NewEntryKind, keyboard: boolean): Promise<void> {
  if (next === inputs.value.kind || saving.value) return
  const title = dialogRef.value?.entryTitle() ?? ''
  inputs.value = dialogInputsFor(next, props.context, title)
  await nextTick()
  if (keyboard) pickerRef.value?.focusSelected()
}

/** Erst ein gespeicherter Eintrag zählt als «zuletzt genutzt», ein blosser Wechsel nicht. */
function onSaved(): void {
  rememberKind(inputs.value.kind)
}

/**
 * Escape für Aufgabe und Termin (Besorgung und Sendung haben ihn im Rahmen):
 * nur, wenn dieses Fenster oben liegt (keine Serien-Rückfrage, kein
 * Besorgen-Dialog darüber), nie während einer Komposition und nicht, wenn
 * ein Feld darin die Taste schon verbraucht hat.
 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
  if (inputs.value.kind !== 'task' && inputs.value.kind !== 'event') return
  const picker = pickerRef.value?.element
  const top = topModalDialog()
  if (!picker || !top || !top.contains(picker)) return
  event.preventDefault()
  emit('close')
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <TaskDialog
    v-if="inputs.kind === 'task'"
    key="task"
    ref="dialogRef"
    :open="true"
    :task="null"
    heading="Neu erfassen"
    :default-tag-id="inputs.defaultTagId"
    :default-title="inputs.defaultTitle"
    @close="emit('close')"
    @saved="onSaved"
  >
    <template #kopf>
      <NewEntryKindPicker
        ref="pickerRef"
        :model-value="inputs.kind"
        :disabled="saving"
        @select="switchTo"
      />
    </template>
  </TaskDialog>
  <EventDialog
    v-else-if="inputs.kind === 'event'"
    key="event"
    ref="dialogRef"
    :open="true"
    :event="null"
    heading="Neu erfassen"
    :prefill="inputs.prefill"
    @close="emit('close')"
    @saved="onSaved"
  >
    <template #kopf>
      <NewEntryKindPicker
        ref="pickerRef"
        :model-value="inputs.kind"
        :disabled="saving"
        @select="switchTo"
      />
    </template>
  </EventDialog>
  <ItemDialog
    v-else-if="inputs.kind === 'item'"
    key="item"
    ref="dialogRef"
    :item-id="null"
    heading="Neu erfassen"
    :draft="inputs.draft"
    @close="emit('close')"
    @saved="onSaved"
  >
    <template #kopf>
      <NewEntryKindPicker
        ref="pickerRef"
        :model-value="inputs.kind"
        :disabled="saving"
        @select="switchTo"
      />
    </template>
  </ItemDialog>
  <ShipmentDialog
    v-else
    key="shipment"
    ref="dialogRef"
    :shipment-id="null"
    heading="Neu erfassen"
    :draft="inputs.draft"
    @close="emit('close')"
    @saved="onSaved"
  >
    <template #kopf>
      <NewEntryKindPicker
        ref="pickerRef"
        :model-value="inputs.kind"
        :disabled="saving"
        @select="switchTo"
      />
    </template>
  </ShipmentDialog>
</template>
