<script setup lang="ts">
import type { TemplateDto } from '@planner/shared'
import { LayoutTemplate } from 'lucide-vue-next'
import { ref, watch } from 'vue'
import { useTemplates } from '@/api/queries'

/**
 * „Aus Vorlage" im Kopf eines Anlege-Dialogs.
 *
 * Bietet alle Vorlagen des Mandanten für die Objektart an.
 *
 * Erscheint nur, wenn es etwas anzubieten gibt: ein leeres Auswahlfeld wäre
 * ein Hinweis auf eine Funktion, die hier gerade nichts tut.
 */
const props = defineProps<{ entityType: 'TASK' | 'EVENT' }>()
const emit = defineEmits<{ apply: [TemplateDto] }>()

const templates = useTemplates(() => ({ entityType: props.entityType }))

const chosen = ref('')

// Verschwindet die gewählte Vorlage (anderswo gelöscht), soll das Feld nicht
// eine Auswahl anzeigen, die es nicht mehr gibt. Die schon übernommenen
// Werte bleiben im Formular — sie sind jetzt Eingaben.
watch(
  () => templates.data.value,
  (list) => {
    if (chosen.value && !list?.some((template) => template.id === chosen.value)) chosen.value = ''
  },
)

function onChange(): void {
  const template = templates.data.value?.find((entry) => entry.id === chosen.value)
  if (template) emit('apply', template)
}
</script>

<template>
  <label
    v-if="(templates.data.value ?? []).length > 0"
    class="flex items-center gap-1.5 text-sm text-muted-foreground"
  >
    <LayoutTemplate class="size-4 shrink-0" aria-hidden="true" />
    <span class="sr-only">Aus Vorlage</span>
    <select
      v-model="chosen"
      class="h-8 max-w-48 rounded-md border border-input bg-background px-2 text-sm text-foreground"
      data-testid="template-picker"
      @change="onChange"
    >
      <option value="">Aus Vorlage …</option>
      <option
        v-for="template in templates.data.value ?? []"
        :key="template.id"
        :value="template.id"
      >
        {{ template.name }}
      </option>
    </select>
  </label>
</template>
