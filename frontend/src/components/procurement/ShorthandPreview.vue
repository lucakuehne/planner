<script setup lang="ts">
import {
  localDateOf,
  parseItemShorthand,
  parseShipmentShorthand,
  resolveShopQuery,
  shopNameFromQuery,
  startOfLocalDay,
  type PlainDate,
  type ShopDto,
} from '@planner/shared'
import { computed } from 'vue'
import { formatDayMonth, formatWeekday } from '@/composables/useFormat'

/**
 * Zeigt, was die Kurzschrift-Zeile aus der Kurzschrift liest — als Marken
 * unter dem Eingabefeld, noch bevor man absendet.
 *
 * Wer «Milch 2l @coop bis fr» tippt, soll sehen, dass «fr» der Freitag ist
 * und «@coop» der Laden Coop — und vor allem, wenn etwas **nicht** erkannt
 * wurde: ein unbekannter Laden wird beim Absenden neu angelegt, ein
 * mehrdeutiger fällt weg (durchgestrichen).
 */
const props = defineProps<{
  kind: 'item' | 'shipment'
  text: string
  shops: ShopDto[]
}>()

interface Chip {
  key: string
  label: string
  /** Kleine Vorsilbe wie «Laden» oder «bis». */
  prefix?: string
  tone: 'default' | 'new' | 'ambiguous'
  title?: string
}

const KIND_LABELS = {
  EXPECTED: 'Erwartet',
  READY: 'Liegt bereit',
  RETURN: 'Rücksendung',
  SEND: 'Verschicken',
} as const

function formatPlainDate(date: PlainDate): string {
  const day = startOfLocalDay(date)
  return `${formatWeekday(day)} ${formatDayMonth(day)}`
}

function shopChip(key: string, prefix: string, query: string): Chip {
  const resolved = resolveShopQuery(query, props.shops)
  if (resolved.kind === 'MATCH') {
    const shop = props.shops.find((s) => s.id === resolved.shopId)
    return { key, prefix, label: shop?.name ?? query, tone: 'default' }
  }
  if (resolved.kind === 'AMBIGUOUS') {
    return { key, prefix, label: query, tone: 'ambiguous', title: 'Laden nicht eindeutig' }
  }
  // Genau so geschrieben, wie der Laden beim Absenden angelegt wird.
  return {
    key,
    prefix,
    label: `${shopNameFromQuery(query)} · neuer Laden`,
    tone: 'new',
    title: 'Wird neu angelegt',
  }
}

const chips = computed<Chip[]>(() => {
  const text = props.text.trim()
  if (!text) return []
  const today = localDateOf(new Date())
  const out: Chip[] = []

  if (props.kind === 'item') {
    const parsed = parseItemShorthand(text, today)
    parsed.shopQueries.forEach((query, index) => {
      out.push(shopChip(`shop-${index}`, index === 0 ? 'Laden' : 'auch', query))
    })
    if (parsed.quantity) {
      out.push({ key: 'quantity', prefix: 'Menge', label: parsed.quantity, tone: 'default' })
    }
    if (parsed.neededBy) {
      out.push({
        key: 'needed',
        prefix: 'bis',
        label: formatPlainDate(parsed.neededBy),
        tone: 'default',
      })
    }
    return out
  }

  const parsed = parseShipmentShorthand(text, today)
  out.push({ key: 'kind', prefix: 'Art', label: KIND_LABELS[parsed.kind], tone: 'default' })
  if (parsed.merchantQuery) out.push(shopChip('merchant', 'Händler', parsed.merchantQuery))
  if (parsed.placeQuery) {
    out.push(
      shopChip('place', parsed.kind === 'READY' ? 'Abholen bei' : 'Abgeben bei', parsed.placeQuery),
    )
  }
  if (parsed.date) {
    const prefix =
      parsed.kind === 'EXPECTED'
        ? 'erwartet'
        : parsed.kind === 'READY'
          ? 'abholen bis'
          : 'aufgeben bis'
    out.push({ key: 'date', prefix, label: formatPlainDate(parsed.date), tone: 'default' })
  }
  if (parsed.tracking) {
    out.push({ key: 'tracking', prefix: 'Sendungsnr.', label: parsed.tracking, tone: 'default' })
  }
  if (parsed.replaceNeeded) out.push({ key: 'replace', label: 'Ersatz nötig', tone: 'default' })
  return out
})

const TONE_CLASSES: Record<Chip['tone'], string> = {
  default: 'border-border bg-muted text-foreground',
  new: 'border-dashed border-primary/60 text-primary',
  ambiguous: 'border-destructive/50 text-muted-foreground line-through',
}
</script>

<template>
  <ul
    v-if="chips.length > 0"
    class="flex flex-wrap gap-1.5"
    aria-label="Erkannt"
    data-testid="shorthand-preview"
  >
    <li
      v-for="chip in chips"
      :key="chip.key"
      class="inline-flex max-w-full items-center gap-1 truncate rounded-full border px-2 py-0.5 text-xs"
      :class="TONE_CLASSES[chip.tone]"
      :title="chip.title"
    >
      <span v-if="chip.prefix" class="text-muted-foreground">{{ chip.prefix }}</span>
      <span class="truncate">{{ chip.label }}</span>
    </li>
  </ul>
</template>
