<script setup lang="ts">
import type { TemplateDto } from '@planner/shared'
import { LayoutTemplate } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { useTemplates } from '@/api/queries'
import { templateOptionText } from '@/lib/template-steps'

/**
 * „Aus Vorlage" im Kopf eines Anlege-Dialogs.
 *
 * Bietet alle Vorlagen des Mandanten für die Objektart an, die mit Schritten
 * erkennbar an «3 Schritte».
 *
 * Erscheint nur, wenn es etwas anzubieten gibt: ein leeres Auswahlfeld wäre
 * ein Hinweis auf eine Funktion, die hier gerade nichts tut.
 */
const props = defineProps<{ entityType: 'TASK' | 'EVENT' }>()
const emit = defineEmits<{ apply: [TemplateDto]; clear: [] }>()

/** Die gewählte Vorlage in ihrem jetzigen Stand; `null` hebt die Wahl auf. */
const template = defineModel<TemplateDto | null>('template', { default: null })

const templates = useTemplates(() => ({ entityType: props.entityType }))
const list = computed(() => templates.data.value ?? [])

// Ändert sich die gewählte Vorlage anderswo, gilt der neue Stand; verschwindet
// sie, ist die Wahl aufgehoben. Die schon übernommenen Werte bleiben im
// Formular — sie sind jetzt Eingaben.
watch(list, (entries) => {
  if (!template.value) return
  const id = template.value.id
  choose(entries.find((entry) => entry.id === id) ?? null)
})

/** Gibt den Stand zurück: `template.value` zeigt ihn erst, wenn der Dialog nachzieht. */
function choose(next: TemplateDto | null): TemplateDto | null {
  template.value = next
  if (!next) emit('clear')
  return next
}

const select = ref<HTMLSelectElement | null>(null)
defineExpose({ focus: () => select.value?.focus({ preventScroll: true }) })

function onChange(event: Event): void {
  const id = (event.target as HTMLSelectElement).value
  const next = choose(list.value.find((entry) => entry.id === id) ?? null)
  if (next) emit('apply', next)
}
</script>

<template>
  <label
    v-if="list.length > 0"
    class="flex max-w-full min-w-0 items-center gap-1.5 text-sm text-muted-foreground"
  >
    <LayoutTemplate class="size-4 shrink-0" aria-hidden="true" />
    <span class="sr-only">Aus Vorlage</span>
    <select
      ref="select"
      :value="template?.id ?? ''"
      class="h-8 min-w-0 max-w-64 rounded-md border border-input bg-background px-2 text-sm text-foreground max-md:h-11 max-md:text-base pointer-coarse:h-11"
      data-testid="template-picker"
      @change="onChange"
    >
      <option value="">Aus Vorlage …</option>
      <option v-for="entry in list" :key="entry.id" :value="entry.id">
        {{ templateOptionText(entry) }}
      </option>
    </select>
  </label>
</template>
