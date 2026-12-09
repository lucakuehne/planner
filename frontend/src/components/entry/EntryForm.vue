<script setup lang="ts">
import type { TaskDto } from '@planner/shared'
import { ref } from 'vue'
import EventDialog from '@/components/event/EventDialog.vue'
import ItemDialog from '@/components/procurement/ItemDialog.vue'
import ShipmentDialog from '@/components/procurement/ShipmentDialog.vue'
import TaskDialog from '@/components/task/TaskDialog.vue'
import type { DialogInputs, NewEntryKind } from '@/lib/new-entry'

/**
 * Das volle Formular einer Art, eingebettet in «Neu erfassen»
 * (`docs/spec-erfassen.md`, 7.2): genau einer der vier Dialoge im
 * Anlegemodus, ohne Hülle, Fokusfalle und eigenes Escape.
 *
 * Der Aufrufer hängt bei jedem Aufklappen und Wechsel ein frisches Formular
 * ein (`:key`). `saved` kommt vor `close`; der Aufrufer behandelt das
 * folgende `close` dann als «angelegt», nicht als Abbrechen.
 */
defineProps<{ inputs: DialogInputs }>()
const emit = defineEmits<{
  /** Angelegt; `title` für die Meldung der Aufgabe. */
  saved: [kind: NewEntryKind, title: string]
  close: []
}>()

interface EmbeddedForm {
  entryTitle: () => string
  isSaving: () => boolean
  isDirty: () => boolean
}

const form = ref<EmbeddedForm | null>(null)

defineExpose({
  entryTitle: (): string => form.value?.entryTitle() ?? '',
  isSaving: (): boolean => form.value?.isSaving() ?? false,
  isDirty: (): boolean => form.value?.isDirty() ?? false,
})

function onTaskSaved(task: TaskDto): void {
  emit('saved', 'task', task.title)
}
</script>

<template>
  <TaskDialog
    v-if="inputs.kind === 'task'"
    ref="form"
    embedded
    :open="true"
    :task="null"
    :default-tag-id="inputs.defaultTagId"
    :default-title="inputs.defaultTitle"
    @saved="onTaskSaved"
    @close="emit('close')"
  />
  <EventDialog
    v-else-if="inputs.kind === 'event'"
    ref="form"
    embedded
    :open="true"
    :event="null"
    :prefill="inputs.prefill"
    @saved="emit('saved', 'event', $event.title)"
    @close="emit('close')"
  />
  <ItemDialog
    v-else-if="inputs.kind === 'item'"
    ref="form"
    embedded
    :item-id="null"
    :draft="inputs.draft"
    @saved="emit('saved', 'item', '')"
    @close="emit('close')"
  />
  <ShipmentDialog
    v-else
    ref="form"
    embedded
    :shipment-id="null"
    :draft="inputs.draft"
    @saved="emit('saved', 'shipment', '')"
    @close="emit('close')"
  />
</template>
