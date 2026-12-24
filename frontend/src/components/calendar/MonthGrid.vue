<script setup lang="ts">
import type {
  CalendarWindowDto,
  DueChipDto,
  EventDto,
  PlainDate,
  ShipmentChipDto,
} from '@planner/shared'
import { NEUTRAL_COLOR, eachLocalDate, localDateOf } from '@planner/shared'
import { computed } from 'vue'
import ShipmentChip from '@/components/calendar/ShipmentChip.vue'
import { formatTime } from '@/composables/useFormat'
import { entryColor, TAGS_ENABLED } from '@/lib/features'
import { titleWithParent } from '@/lib/steps'
import type { Area } from '@/router/routes'

/**
 * Monatsraster.
 *
 * Bewusst schlicht: pro Tag höchstens vier Einträge plus „+N weitere". Ein
 * Monat mit hundert sichtbaren Terminen ist unlesbar, und Virtualisierung
 * wäre für einen persönlichen Kalender verschwendete Mühe.
 *
 * `art` entscheidet, was zu sehen ist: im Terminbereich die Termine, im
 * Aufgabenbereich die Fälligkeiten. Beides gleichzeitig wäre bequem, machte
 * aber die Seitenleiste zur Beschriftung, die nicht hält, was sie verspricht —
 * und liesse die vier Plätze je Tag systematisch von Terminen belegen.
 */
const props = defineProps<{
  data: CalendarWindowDto | undefined
  from: PlainDate
  to: PlainDate
  month: number
  art: Area
}>()
const emit = defineEmits<{
  selectEvent: [EventDto]
  selectTask: [DueChipDto]
  selectDay: [PlainDate]
}>()

const MAX_PER_DAY = 4
const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']

const days = computed(() => eachLocalDate(props.from, props.to))

interface DayEntry {
  kind: 'event' | 'chip' | 'shipment'
  id: string
  title: string
  color: string
  time: string | null
  event?: EventDto
  chip?: DueChipDto
  shipment?: ShipmentChipDto
  isOverdue?: boolean
  status?: string
  busy?: boolean
}

/**
 * Sendungen stehen in beiden Bereichen, hinten angehängt: ein erwartetes
 * Paket gehört zu den Terminen des Tages, eine Abholfrist zu dem, was fällig
 * ist. Hinten, damit sie die vier Plätze nicht vor den eigenen Einträgen
 * belegen.
 */
function shipmentEntriesFor(date: PlainDate): DayEntry[] {
  return (props.data?.shipmentChips ?? [])
    .filter((chip) => chip.date === date)
    .map<DayEntry>((chip) => ({
      kind: 'shipment',
      id: `shipment-${chip.shipmentId}`,
      title: chip.title,
      color: NEUTRAL_COLOR,
      time: null,
      shipment: chip,
      isOverdue: chip.isOverdue,
    }))
}

/** Was an diesem Tag im aktuellen Bereich zu sehen ist. */
function entriesFor(date: PlainDate): DayEntry[] {
  return [...ownEntriesFor(date), ...shipmentEntriesFor(date)]
}

/** Was an diesem Tag zum Bereich selbst gehört. */
function ownEntriesFor(date: PlainDate): DayEntry[] {
  if (props.art === 'aufgaben') {
    return (props.data?.dueChips ?? [])
      .filter((chip) => chip.date === date)
      .map<DayEntry>((chip) => ({
        kind: 'chip',
        id: chip.taskId,
        title: titleWithParent(chip.title, chip.parentTitle),
        color: chip.color ?? NEUTRAL_COLOR,
        time: null,
        chip,
        isOverdue: chip.isOverdue,
      }))
  }

  const events = (props.data?.events ?? [])
    .filter((event) =>
      event.isAllDay
        ? (event.startDate ?? '') <= date && date <= (event.endDate ?? event.startDate ?? '')
        : // Ortsdatum, nicht UTC-Datum: `occupiesFrom` ist ein UTC-Zeitstempel,
          // und die ersten zehn Zeichen davon abzuschneiden verschiebt jeden
          // Termin der ersten Nachtstunden um einen Tag nach hinten.
          localDateOf(new Date(event.occupiesFrom)) <= date &&
          date <= localDateOf(new Date(event.occupiesTo)),
    )
    .map<DayEntry>((event) => ({
      kind: 'event',
      id: event.id,
      title: `${event.seriesId ? '↻ ' : ''}${event.title}`,
      color: entryColor(event.color),
      time: event.isAllDay ? null : formatTime(event.startsAt),
      event,
      status: event.status,
      busy: event.busy,
    }))

  return events
}

const isToday = (date: PlainDate): boolean =>
  date === new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Zurich' })

const inMonth = (date: PlainDate): boolean => Number(date.slice(5, 7)) === props.month
</script>

<template>
  <div>
    <div class="grid grid-cols-7 border-b text-center text-xs text-muted-foreground">
      <div v-for="weekday in WEEKDAYS" :key="weekday" class="py-1.5">{{ weekday }}</div>
    </div>

    <div class="grid grid-cols-7">
      <div
        v-for="date in days"
        :key="date"
        class="min-h-[6.5rem] border-b border-r p-1 last:border-r-0"
        :class="[
          inMonth(date) ? '' : 'bg-muted/30 text-muted-foreground',
          isToday(date) ? 'bg-accent/40' : '',
        ]"
      >
        <button
          class="mb-1 block w-full text-left text-xs tabular-nums hover:underline"
          :class="isToday(date) ? 'font-semibold' : ''"
          @click="emit('selectDay', date)"
        >
          {{ Number(date.slice(8)) }}
        </button>

        <div class="space-y-0.5">
          <template v-for="entry in entriesFor(date).slice(0, MAX_PER_DAY)" :key="entry.id">
            <button
              v-if="entry.kind === 'event'"
              class="flex w-full items-center gap-1 truncate rounded px-1 py-0.5 text-left text-[11px] text-white"
              :class="
                entry.status === 'NOT_COMPLETED'
                  ? 'opacity-45 line-through'
                  : entry.status === 'PROVISIONAL'
                    ? 'opacity-90'
                    : ''
              "
              :style="{
                backgroundColor: entry.color,
                // «Belegt keine Zeit»: gestrichelt umrandet, wie im Wochenraster.
                ...(entry.busy === false
                  ? { outline: '2px dashed rgba(255,255,255,.9)', outlineOffset: '-3px' }
                  : {}),
                ...(entry.status === 'PROVISIONAL'
                  ? {
                      backgroundImage:
                        'repeating-linear-gradient(45deg, rgba(255,255,255,.55) 0 4px, transparent 4px 8px)',
                    }
                  : {}),
              }"
              @click="emit('selectEvent', entry.event!)"
            >
              <span v-if="entry.time" class="shrink-0 tabular-nums opacity-90">
                {{ entry.time }}
              </span>
              <span class="truncate">{{ entry.title }}</span>
            </button>

            <ShipmentChip v-else-if="entry.kind === 'shipment'" :chip="entry.shipment!" />

            <!-- Fälligkeits-Chip: die Aufgabe selbst, nicht ein Termin -->
            <button
              v-else
              class="flex w-full items-center gap-1 truncate rounded border px-1 py-0.5 text-left text-[11px] hover:bg-accent"
              :class="entry.isOverdue ? 'border-destructive/50 text-destructive' : ''"
              :title="`Fällig: ${entry.title}`"
              @click="emit('selectTask', entry.chip!)"
            >
              <span
                v-if="TAGS_ENABLED"
                class="size-1.5 shrink-0 rounded-full"
                :style="{ backgroundColor: entry.color }"
                aria-hidden="true"
              />
              <span class="truncate">{{ entry.title }}</span>
            </button>
          </template>

          <button
            v-if="entriesFor(date).length > MAX_PER_DAY"
            class="w-full px-1 text-left text-[11px] text-muted-foreground hover:underline"
            @click="emit('selectDay', date)"
          >
            +{{ entriesFor(date).length - MAX_PER_DAY }} weitere
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
