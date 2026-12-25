<script setup lang="ts">
import { templateSteps, type TemplateDto } from '@planner/shared'
import { computed, useId } from 'vue'
import { useShops } from '@/api/queries'
import { templateStepText } from '@/lib/template-steps'

/**
 * Die Schritte einer Vorlage, nur zum Lesen: beim Anlegen einer Aufgabe und in
 * der Vorlagenverwaltung. Ohne Kästchen, denn abzuhaken gibt es hier nichts.
 * Geändert werden Schritte an einer Aufgabe, die man danach wieder als Vorlage
 * speichert. Der Slot trägt den Satz dazu und Knöpfe.
 */
const props = defineProps<{ template: Pick<TemplateDto, 'items'>; heading: string }>()

const headingId = useId()
const shops = useShops()
const placeNames = computed(
  () => new Map((shops.data.value ?? []).map((shop) => [shop.id, shop.name])),
)
const rows = computed(() =>
  templateSteps(props.template).map((step) => ({
    title: step.title,
    text: templateStepText(step, placeNames.value),
  })),
)
</script>

<template>
  <section
    class="space-y-2 rounded-lg border px-4 py-3"
    :aria-labelledby="headingId"
    data-testid="template-steps"
  >
    <h3 :id="headingId" class="break-words text-sm font-medium">{{ heading }}</h3>
    <ol class="list-decimal space-y-1 pl-5 text-sm marker:text-muted-foreground">
      <li v-for="(row, index) in rows" :key="index" class="break-words">
        {{ row.title }}
        <p v-if="row.text" class="text-xs text-muted-foreground">{{ row.text }}</p>
      </li>
    </ol>
    <slot />
  </section>
</template>
