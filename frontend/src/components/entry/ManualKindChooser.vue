<script setup lang="ts">
import { CalendarDays, CircleCheck, Package, ShoppingBasket } from 'lucide-vue-next'
import { ref, type Component } from 'vue'
import { ENTRY_LABELS, NEW_ENTRY_KINDS, gridKindForKey, type NewEntryKind } from '@/lib/new-entry'

/**
 * Die Auswahl unter «Manuell» (`docs/spec-erfassen.md`, 20.2): Termin,
 * Aufgabe, Besorgung, Sendung. Ein Tipp öffnet das volle Formular der Art;
 * über «‹ Andere Art» kommt man hierher zurück.
 *
 * Vier gleich grosse Knöpfe, zwei mal zwei (auch auf dem Handy, je mindestens
 * 44 px hoch). Die Pfeiltasten folgen dem Raster (hoch und runter in der
 * Spalte, links und rechts der Reihe nach), Enter oder Leertaste wählt.
 */
defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{ select: [kind: NewEntryKind] }>()

const ICONS: Record<NewEntryKind, Component> = {
  event: CalendarDays,
  task: CircleCheck,
  item: ShoppingBasket,
  shipment: Package,
}

const HINTS: Record<NewEntryKind, string> = {
  event: 'mit Datum und Uhrzeit',
  task: 'etwas zu erledigen',
  item: 'auf die Einkaufsliste',
  shipment: 'ein Paket, das kommt oder geht',
}

const buttons = new Map<NewEntryKind, HTMLButtonElement>()

function setButton(kind: NewEntryKind, element: unknown): void {
  if (element instanceof HTMLButtonElement) buttons.set(kind, element)
  else buttons.delete(kind)
}

function onKeydown(kind: NewEntryKind, event: KeyboardEvent): void {
  if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
  const next = gridKindForKey(kind, event.key, NEW_ENTRY_KINDS, 2)
  if (!next) return
  event.preventDefault()
  buttons.get(next)?.focus()
}

const root = ref<HTMLElement | null>(null)

/** Der Knopf für den ersten Fokus: die zuletzt offene Art, sonst die erste. */
function button(kind: NewEntryKind | null = null): HTMLElement | null {
  return buttons.get(kind ?? NEW_ENTRY_KINDS[0]) ?? null
}

defineExpose({ button, element: root })
</script>

<template>
  <div ref="root" class="space-y-3" data-testid="manual-kinds">
    <p class="text-sm text-muted-foreground">Was möchtest du von Hand erfassen?</p>
    <div class="grid grid-cols-2 gap-2" role="group" aria-label="Art wählen">
      <button
        v-for="kind in NEW_ENTRY_KINDS"
        :key="kind"
        :ref="(element) => setButton(kind, element)"
        type="button"
        class="flex min-h-16 items-center gap-3 rounded-lg border bg-background px-3 py-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
        :disabled="disabled"
        :data-testid="`manual-kind-${kind}`"
        @click="emit('select', kind)"
        @keydown="onKeydown(kind, $event)"
      >
        <component
          :is="ICONS[kind]"
          class="size-5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <span class="min-w-0">
          <span class="block text-sm font-medium">{{ ENTRY_LABELS[kind] }}</span>
          <span class="block text-xs text-muted-foreground max-[360px]:hidden">
            {{ HINTS[kind] }}
          </span>
        </span>
      </button>
    </div>
  </div>
</template>
