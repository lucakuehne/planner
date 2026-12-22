<script setup lang="ts">
import type { ProcurementItemDto } from '@planner/shared'
import { Check, CloudOff } from 'lucide-vue-next'
import { computed } from 'vue'
import {
  ITEM_STATE_BADGES,
  formatPlainDateRelative,
  orderedLine,
  todayPlain,
} from './procurementFormat'

/**
 * Eine Zeile der Einkaufsliste: Haken, Name, Menge, «bis», Zustandsmarke.
 *
 * `large` ist der Ladenmodus: mindestens 56 px hoch und ein grosser Haken,
 * damit man mit dem Korb in der einen und dem Telefon in der anderen Hand
 * trifft. Im Auswahlmodus wird der Haken zur Auswahl («Bestellt bei …»).
 *
 * Bestellt (`ORDERED`): zurückgenommen grau, mit «bestellt bei … · seit …»
 * statt «bis»; der Haken macht ihn wie gewohnt zu besorgt.
 */
const props = defineProps<{
  item: ProcurementItemDto
  large?: boolean
  selectable?: boolean
  selected?: boolean
  /** Der Haken wartet noch auf Empfang. */
  waiting?: boolean
  /** Name nicht antippbar (Ladenmodus: dort zählt nur der Haken). */
  plain?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ toggle: [acquired: boolean]; select: []; open: [] }>()

const done = computed(() => props.item.acquiredAt !== null)
const badge = computed(() => ITEM_STATE_BADGES[props.item.state])
const ordered = computed(() => props.item.state === 'ORDERED')
const orderText = computed(() => orderedLine(props.item))
const isDue = computed(
  () =>
    props.item.neededBy !== null &&
    !done.value &&
    !ordered.value &&
    props.item.neededBy <= todayPlain(),
)

function onBox(): void {
  if (props.selectable) emit('select')
  else emit('toggle', !done.value)
}

function onRow(): void {
  if (props.selectable) emit('select')
  else if (props.plain) emit('toggle', !done.value)
  else emit('open')
}
</script>

<template>
  <div
    class="flex items-center gap-3 border-b px-3 last:border-b-0"
    :class="large ? 'min-h-14 py-2' : 'min-h-11 py-1.5'"
    data-testid="item-row"
  >
    <button
      type="button"
      class="touch-hit flex shrink-0 items-center justify-center border-2 transition-colors"
      :class="[
        large ? 'size-8' : 'size-6 max-md:size-7',
        selectable ? 'rounded-md' : 'rounded-full',
        (selectable ? selected : done)
          ? 'border-success bg-success text-white'
          : 'border-muted-foreground/40 hover:border-foreground',
      ]"
      :aria-label="
        selectable
          ? selected
            ? `${item.name} abwählen`
            : `${item.name} auswählen`
          : done
            ? `${item.name}: Haken zurücknehmen`
            : `${item.name} abhaken`
      "
      :aria-pressed="selectable ? selected : done"
      :disabled="disabled"
      @click="onBox"
    >
      <Check
        v-if="selectable ? selected : done"
        :class="large ? 'size-5' : 'size-4'"
        aria-hidden="true"
      />
    </button>

    <button
      type="button"
      class="flex min-w-0 flex-1 flex-col items-start py-1 text-left"
      :disabled="disabled"
      @click="onRow"
    >
      <span class="flex w-full flex-wrap items-baseline gap-x-2">
        <span
          class="break-words"
          :class="[
            large ? 'text-base' : 'text-sm',
            done ? 'text-muted-foreground line-through' : ordered ? 'text-muted-foreground' : '',
          ]"
        >
          {{ item.name }}
        </span>
        <span v-if="item.quantity" class="text-sm text-muted-foreground">{{ item.quantity }}</span>
      </span>
      <span
        v-if="item.neededBy || badge || orderText || waiting || item.note"
        class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"
      >
        <span v-if="orderText" data-testid="item-ordered">{{ orderText }}</span>
        <span v-if="item.neededBy" :class="isDue ? 'font-medium text-destructive' : ''">
          bis {{ formatPlainDateRelative(item.neededBy) }}
        </span>
        <span
          v-if="badge"
          class="rounded-full border px-1.5 py-px"
          :class="item.state === 'READY' ? 'border-primary/50 text-primary' : ''"
          data-testid="item-badge"
        >
          {{ badge }}
        </span>
        <span v-if="waiting" class="flex items-center gap-1" title="Wartet auf Empfang">
          <CloudOff class="size-3" aria-hidden="true" />
          wartet
        </span>
        <span v-if="item.note && !large" class="truncate">{{ item.note }}</span>
      </span>
    </button>
    <slot name="end" />
  </div>
</template>
