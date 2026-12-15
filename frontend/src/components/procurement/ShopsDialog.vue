<script setup lang="ts">
import PlacesEditor from './PlacesEditor.vue'
import ProcurementDialogFrame from './ProcurementDialogFrame.vue'

/**
 * «Orte verwalten» aus Besorgen — dieselbe Verwaltung wie in den
 * Einstellungen (`PlacesEditor`).
 */
const emit = defineEmits<{ close: [] }>()
</script>

<template>
  <ProcurementDialogFrame title="Orte verwalten" testid="shops-dialog" @close="emit('close')">
    <PlacesEditor />
  </ProcurementDialogFrame>
</template>
