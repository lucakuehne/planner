<script setup lang="ts">
import {
  NEUTRAL_COLOR,
  eachLocalDate,
  endOfLocalDayExclusive,
  layoutOverlapping,
  makeInterval,
  startOfLocalDay,
  type CalendarWindowDto,
  type DueChipDto,
  type EventDto,
  type PlainDate,
  type ShipmentChipDto,
  type TimeBlockDto,
} from '@planner/shared'
import { computed, onMounted, ref, watch } from 'vue'
import LoadBar from '@/components/calendar/LoadBar.vue'
import ShipmentChip from '@/components/calendar/ShipmentChip.vue'
import { formatTime, formatWeekday } from '@/composables/useFormat'
import { entryColor, TAGS_ENABLED } from '@/lib/features'
import { titleWithParent } from '@/lib/steps'
import type { Area } from '@/router/routes'

/**
 * Wochen- und Tagesraster, selbst gebaut auf CSS-Grid.
 *
 * Keine Kalenderbibliothek: die Anwendung braucht schraffierte provisorische
 * Termine, durchgestrichene nicht durchgeführte, Reisezeit-Puffer als eigene
 * Zone, Fälligkeits-Chips in der Ganztages-Zeile und Zeitblöcke, die sich
 * ziehen und in der Grösse ändern lassen. Gegen fremde Rendering-Annahmen
 * anzukämpfen kostet mehr als das Raster selbst.
 *
 * **Beide Bereiche haben ein Stundenraster, aber mit verschiedenem Inhalt:**
 * unter *Termine* stehen dort die Termine, unter *Aufgaben* die Zeitblöcke —
 * die selbst gelegte Arbeitszeit. Die Ganztages-Zeile trägt entsprechend
 * ganztägige Termine oder Fälligkeits-Chips.
 */
const props = defineProps<{
  data: CalendarWindowDto | undefined
  from: PlainDate
  to: PlainDate
  art: Area
}>()
const emit = defineEmits<{
  selectEvent: [EventDto]
  selectTask: [DueChipDto]
  selectBlock: [TimeBlockDto]
  selectSlot: [{ date: PlainDate; hour: number }]
  moveBlock: [{ id: string; startsAt: string; endsAt: string }]
}>()

const showsEvents = computed(() => props.art === 'termine')

/** Ein Pixel je Minute wäre zu hoch; 48 px je Stunde ist gut lesbar. */
const HOUR_HEIGHT = 48
const HOURS = Array.from({ length: 24 }, (_, hour) => hour)
const DAY_HEIGHT = 24 * HOUR_HEIGHT

/** Raster beim Ziehen: eine Viertelstunde, wie im Plan festgelegt. */
const SNAP_MINUTES = 15

const days = computed(() => eachLocalDate(props.from, props.to))

const allDayEvents = computed(() => (props.data?.events ?? []).filter((event) => event.isAllDay))
const timedEvents = computed(() => (props.data?.events ?? []).filter((event) => !event.isAllDay))
const timeBlocks = computed(() => props.data?.timeBlocks ?? [])

interface DragState {
  id: string
  mode: 'move' | 'resize'
  startsAt: string
  endsAt: string
  /** Wie weit unterhalb des Blockanfangs der Zeiger aufgesetzt hat, in Minuten. */
  grabOffsetMinutes: number
  durationMinutes: number
}

/**
 * Der Block, der gerade gezogen wird — samt seiner vorläufigen Lage.
 *
 * Steht vor `placeables`, weil das Raster ihn dort schon liest: gezeichnet
 * wird die gezogene Lage, nicht die gespeicherte, sonst klebte der Block
 * während des ganzen Zugs an seinem alten Platz.
 */
const dragged = ref<DragState | null>(null)

interface Placeable {
  id: string
  start: Date
  end: Date
  event?: EventDto
  block?: TimeBlockDto
}

/** Was im Stundenraster steht — je nach Bereich Termine oder Zeitblöcke. */
const placeables = computed<Placeable[]>(() =>
  showsEvents.value
    ? timedEvents.value.map((event) => ({
        id: event.id,
        // Der Reisezeit-Puffer gehört ins Bild: er blockiert mit.
        start: new Date(event.occupiesFrom),
        end: new Date(event.occupiesTo),
        event,
      }))
    : timeBlocks.value.map((block) => ({
        id: block.id,
        start: new Date(dragged.value?.id === block.id ? dragged.value.startsAt : block.startsAt),
        end: new Date(dragged.value?.id === block.id ? dragged.value.endsAt : block.endsAt),
        block,
      })),
)

const columns = computed(() =>
  days.value.map((date) => {
    const window = makeInterval(startOfLocalDay(date), endOfLocalDayExclusive(date))
    const inDay = placeables.value.filter(
      (entry) => entry.start < window.end && window.start < entry.end,
    )
    return { date, window, placed: layoutOverlapping(inDay, window) }
  }),
)

function allDayFor(date: PlainDate): EventDto[] {
  return allDayEvents.value.filter(
    (event) => (event.startDate ?? '') <= date && date <= (event.endDate ?? event.startDate ?? ''),
  )
}
function chipsFor(date: PlainDate): DueChipDto[] {
  return (props.data?.dueChips ?? []).filter((chip) => chip.date === date)
}
/**
 * Sendungen in beiden Bereichen: ein erwartetes Paket gehört zu den Terminen
 * des Tages, eine Abholfrist zu dem, was fällig ist. Wer nur einen der
 * beiden Kalender öffnet, soll sie trotzdem sehen.
 */
function shipmentChipsFor(date: PlainDate): ShipmentChipDto[] {
  return (props.data?.shipmentChips ?? []).filter((chip) => chip.date === date)
}

/**
 * Die Tagesauslastung im Kopf.
 *
 * Sie zählt Termine **und** Zeitblöcke — in beiden Bereichen dieselbe Zahl,
 * weil sie beide Male dasselbe bedeutet: wie voll der Tag ist.
 */
function loadFor(date: PlainDate) {
  return props.data?.days.find((day) => day.date === date)
}

const isToday = (date: PlainDate): boolean =>
  date === new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Zurich' })

const nowFraction = computed(() => {
  const now = new Date()
  const local = new Date(now.toLocaleString('en-US', { timeZone: 'Europe/Zurich' }))
  return (local.getHours() * 60 + local.getMinutes()) / 1440
})

/**
 * Beim Öffnen zur ersten belegten Stunde scrollen, sonst zu 7 Uhr.
 *
 * Ein Kalender, der bei Mitternacht steht, zeigt beim Öffnen sieben Stunden
 * Leerraum — man scrollt bei jedem Aufruf zuerst nach unten.
 */
const scrollArea = ref<HTMLElement | null>(null)

function scrollToRelevantHour(): void {
  const container = scrollArea.value
  if (!container) return
  const firstStart = placeables.value
    .map((entry) => entry.start.getHours())
    .sort((a, b) => a - b)[0]
  container.scrollTop = Math.max((firstStart ?? 8) - 1, 0) * HOUR_HEIGHT
}

onMounted(scrollToRelevantHour)
watch(() => props.from, scrollToRelevantHour)

function eventClasses(event: EventDto): string {
  if (event.status === 'NOT_COMPLETED') return 'opacity-45 line-through'
  if (event.status === 'PROVISIONAL') return 'opacity-90'
  return ''
}
function eventStyle(event: EventDto): Record<string, string> {
  const base: Record<string, string> = { backgroundColor: entryColor(event.color) }
  // «Belegt keine Zeit» (etwa ein Lieferfenster): gestrichelt umrandet. Der
  // Termin steht im Raster, zählt aber nicht zur Auslastung — das soll man
  // ihm ansehen, sonst wirkt die Tagesanzeige daneben falsch.
  if (event.busy === false) {
    base.outline = '2px dashed rgba(255,255,255,.9)'
    base.outlineOffset = '-3px'
  }
  if (event.status !== 'PROVISIONAL') return base
  // Provisorisch: schraffiert statt nur blasser — so bleibt es auch bei
  // kleinen Elementen und in Graustufen unterscheidbar.
  return {
    ...base,
    backgroundImage:
      'repeating-linear-gradient(45deg, rgba(255,255,255,.55) 0 4px, transparent 4px 8px)',
  }
}

// ── Zeitblöcke ziehen und in der Grösse ändern ──────────────────────────────
//
// Zeigerereignisse statt HTML5-Drag-and-Drop: auf Touch ist letzteres
// unbrauchbar. Bewegung und Loslassen hängen am `window`, nicht am Element —
// das Loslassen geschieht über einer anderen Tagesspalte, und würde es dort
// ankommen statt beim Griff, endete der Zug nie.

const gridBody = ref<HTMLElement | null>(null)

/**
 * Minuten seit Tagesbeginn an dieser Zeigerhöhe, auf das Raster gerundet.
 *
 * Das Raster selbst scrollt nicht — es liegt in einem scrollenden Behälter,
 * und seine Position verschiebt sich beim Scrollen mit. `getBoundingClientRect`
 * berücksichtigt das bereits; den Scrollstand noch einmal zu addieren wäre
 * eine doppelte Rechnung.
 */
function minutesAt(clientY: number): number | null {
  const grid = gridBody.value
  if (!grid) return null
  const offset = clientY - grid.getBoundingClientRect().top
  return Math.round(((offset / DAY_HEIGHT) * 1440) / SNAP_MINUTES) * SNAP_MINUTES
}

/** Der Kalendertag unter dem Zeiger — Ziehen darf die Spalte wechseln. */
function dateAt(clientX: number, clientY: number): PlainDate | null {
  for (const element of document.elementsFromPoint(clientX, clientY)) {
    const date = (element as HTMLElement).dataset?.day
    if (date) return date as PlainDate
  }
  return null
}

function startDrag(event: PointerEvent, block: TimeBlockDto, mode: 'move' | 'resize'): void {
  if (!event.isPrimary || event.button !== 0) return
  event.stopPropagation()

  const start = new Date(block.startsAt)
  const end = new Date(block.endsAt)
  const pointerMinutes = minutesAt(event.clientY)
  const startMinutes = localMinutes(start)

  dragged.value = {
    id: block.id,
    mode,
    startsAt: block.startsAt,
    endsAt: block.endsAt,
    grabOffsetMinutes: pointerMinutes === null ? 0 : pointerMinutes - startMinutes,
    durationMinutes: Math.round((end.getTime() - start.getTime()) / 60_000),
  }

  window.addEventListener('pointermove', onDragMove)
  window.addEventListener('pointerup', onDragEnd)
  window.addEventListener('pointercancel', cancelDrag)
  window.addEventListener('keydown', onDragKey)
}

/**
 * Minuten seit dem Beginn des Tages, auf dem dieser Zeitpunkt liegt.
 *
 * Gemessen am tatsächlichen Tagesbeginn, nicht an der Uhrzeit: das Raster
 * zeichnet 24 gleiche Stunden, und genau darauf muss sich das Ziehen beziehen.
 */
function localMinutes(instant: Date): number {
  const date = localDateOfIso(instant.toISOString())
  return Math.round((instant.getTime() - startOfLocalDay(date).getTime()) / 60_000)
}

function onDragMove(event: PointerEvent): void {
  const drag = dragged.value
  if (!drag) return
  if (event.cancelable) event.preventDefault()

  const minutes = minutesAt(event.clientY)
  if (minutes === null) return
  const date = dateAt(event.clientX, event.clientY) ?? localDateOfIso(drag.startsAt)

  if (drag.mode === 'move') {
    const start = Math.min(Math.max(minutes - drag.grabOffsetMinutes, 0), 1440 - SNAP_MINUTES)
    drag.startsAt = isoAt(date, start)
    drag.endsAt = isoAt(date, Math.min(start + drag.durationMinutes, 1440))
    return
  }

  // Grössenänderung: der Anfang bleibt, das Ende folgt dem Zeiger — und ein
  // Block ohne Dauer wäre unsichtbar, deshalb mindestens ein Rasterschritt.
  const startMinutes = localMinutes(new Date(drag.startsAt))
  const end = Math.min(Math.max(minutes, startMinutes + SNAP_MINUTES), 1440)
  drag.endsAt = isoAt(localDateOfIso(drag.startsAt), end)
}

function onDragKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') cancelDrag()
}

function onDragEnd(): void {
  const drag = dragged.value
  stopListening()
  dragged.value = null
  if (!drag) return
  // Nur melden, wenn sich wirklich etwas geändert hat.
  const block = timeBlocks.value.find((entry) => entry.id === drag.id)
  if (!block || (block.startsAt === drag.startsAt && block.endsAt === drag.endsAt)) return
  emit('moveBlock', { id: drag.id, startsAt: drag.startsAt, endsAt: drag.endsAt })
}

function cancelDrag(): void {
  stopListening()
  dragged.value = null
}

function stopListening(): void {
  window.removeEventListener('pointermove', onDragMove)
  window.removeEventListener('pointerup', onDragEnd)
  window.removeEventListener('pointercancel', cancelDrag)
  window.removeEventListener('keydown', onDragKey)
}

/** Ortszeit-Datum eines Zeitstempels. */
function localDateOfIso(iso: string): PlainDate {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Europe/Zurich' }) as PlainDate
}

/**
 * Aus Kalendertag und Minuten seit Tagesbeginn einen Zeitpunkt bauen.
 *
 * Bewusst als Zeitspanne ab dem Tagesbeginn und nicht als Uhrzeit: das Raster
 * zeichnet 24 gleich hohe Stunden, also bedeutet „ein Drittel der Höhe" acht
 * verstrichene Stunden. An den Umstellungstagen weicht das um eine Stunde von
 * der Uhr ab — aber das Bild, auf das der Zeiger zeigt, ist die Zeitspanne.
 */
function isoAt(date: PlainDate, minutes: number): string {
  return new Date(startOfLocalDay(date).getTime() + minutes * 60_000).toISOString()
}
</script>

<template>
  <div class="overflow-x-auto">
    <!-- Die Mindestbreite nur mit mehreren Spalten: der einzelne Tag passt aufs Telefon. -->
    <div :class="days.length > 1 ? 'min-w-[42rem]' : ''">
      <!-- Kopfzeile -->
      <div
        class="sticky top-0 z-20 grid border-b bg-background"
        :style="{ gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` }"
      >
        <div />
        <div
          v-for="date in days"
          :key="date"
          class="border-l px-2 py-1.5 text-center"
          :class="isToday(date) ? 'bg-accent/50' : ''"
        >
          <div class="text-xs text-muted-foreground">{{ formatWeekday(`${date}T12:00:00`) }}</div>
          <div class="text-sm font-medium tabular-nums">{{ Number(date.slice(8)) }}</div>
          <LoadBar
            v-if="loadFor(date)"
            compact
            class="mt-0.5"
            :occupied-minutes="loadFor(date)!.occupiedMinutes"
            :capacity-minutes="loadFor(date)!.capacityMinutes"
            :is-overloaded="loadFor(date)!.isOverloaded"
          />
        </div>
      </div>

      <!-- Ganztages-Zeile: mehrtägige Termine und Abwesenheiten, oder Fälligkeiten -->
      <div
        class="grid border-b bg-muted/30"
        :style="{ gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` }"
      >
        <div class="px-1 py-1 text-right text-[10px] leading-tight text-muted-foreground">
          {{ showsEvents ? 'ganztags' : 'fällig' }}
        </div>
        <div v-for="date in days" :key="date" class="min-h-[2rem] space-y-0.5 border-l p-1">
          <button
            v-for="event in showsEvents ? allDayFor(date) : []"
            :key="event.id"
            class="block w-full truncate rounded px-1.5 py-0.5 text-left text-[11px] text-white"
            :class="eventClasses(event)"
            :style="eventStyle(event)"
            @click="emit('selectEvent', event)"
          >
            <span v-if="event.seriesId" aria-label="Wiederholt sich" title="Wiederholt sich"
              >↻</span
            >
            {{ event.title }}
          </button>

          <!-- Fälligkeits-Chips: Aufgaben erscheinen am Tag ihrer Deadline -->
          <button
            v-for="chip in showsEvents ? [] : chipsFor(date)"
            :key="chip.taskId"
            class="flex w-full items-center gap-1 truncate rounded border px-1.5 py-0.5 text-left text-[11px] hover:bg-accent"
            :class="chip.isOverdue ? 'border-destructive/50 text-destructive' : 'bg-background'"
            :title="`Fällig: ${titleWithParent(chip.title, chip.parentTitle)}`"
            @click="emit('selectTask', chip)"
          >
            <span
              v-if="TAGS_ENABLED"
              class="size-1.5 shrink-0 rounded-full"
              :style="{ backgroundColor: chip.color ?? NEUTRAL_COLOR }"
              aria-hidden="true"
            />
            <span class="truncate">{{ titleWithParent(chip.title, chip.parentTitle) }}</span>
          </button>

          <ShipmentChip
            v-for="chip in shipmentChipsFor(date)"
            :key="chip.shipmentId"
            :chip="chip"
          />
        </div>
      </div>

      <!-- Stundenraster -->
      <!-- `data-drop-scroll`: hier scrollt `useDragToPlan` mit, wenn eine
           Aufgabe aus „Zu planen" an den oberen oder unteren Rand gezogen wird. -->
      <div ref="scrollArea" data-drop-scroll class="max-h-[calc(100dvh-16rem)] overflow-y-auto">
        <div
          ref="gridBody"
          class="relative grid"
          :style="{ gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` }"
        >
          <div>
            <div
              v-for="hour in HOURS"
              :key="hour"
              class="relative border-b border-transparent pr-1 text-right text-[10px] text-muted-foreground"
              :style="{ height: `${HOUR_HEIGHT}px` }"
            >
              <span class="absolute -top-1.5 right-1">{{ hour === 0 ? '' : `${hour}:00` }}</span>
            </div>
          </div>

          <div
            v-for="column in columns"
            :key="column.date"
            :data-day="column.date"
            class="relative border-l"
            :class="isToday(column.date) ? 'bg-accent/20' : ''"
            :style="{ height: `${DAY_HEIGHT}px` }"
          >
            <!-- Stundenlinien; im Terminbereich legt ein Klick einen Termin an -->
            <button
              v-for="hour in HOURS"
              :key="hour"
              class="absolute inset-x-0 border-b border-border/60"
              :class="showsEvents ? 'hover:bg-accent/40' : ''"
              :style="{ top: `${hour * HOUR_HEIGHT}px`, height: `${HOUR_HEIGHT}px` }"
              :aria-label="`${hour}:00 Uhr`"
              :disabled="!showsEvents"
              @click="emit('selectSlot', { date: column.date, hour })"
            />

            <div
              v-if="isToday(column.date)"
              class="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-destructive"
              :style="{ top: `${nowFraction * DAY_HEIGHT}px` }"
              aria-hidden="true"
            />

            <!-- Termin oder Zeitblock, je nach Bereich -->
            <div
              v-for="entry in column.placed"
              :key="entry.item.id"
              class="absolute overflow-hidden rounded text-[11px] leading-tight shadow-sm"
              :class="[
                entry.item.event ? 'text-white' : 'border-l-4 bg-card text-foreground',
                entry.item.event ? eventClasses(entry.item.event) : '',
                entry.item.block?.isDone ? 'opacity-50' : '',
                dragged?.id === entry.item.id ? 'ring-2 ring-ring' : '',
              ]"
              :style="{
                top: `${entry.top * DAY_HEIGHT}px`,
                height: `${Math.max(entry.height * DAY_HEIGHT, 16)}px`,
                left: `calc(${entry.left * 100}% + 2px)`,
                width: `calc(${entry.width * 100}% - 4px)`,
                ...(entry.item.event
                  ? eventStyle(entry.item.event)
                  : { borderLeftColor: entryColor(entry.item.block?.color) }),
              }"
            >
              <button
                v-if="entry.item.event"
                class="size-full px-1.5 py-0.5 text-left"
                @click="emit('selectEvent', entry.item.event)"
              >
                <span class="block truncate font-medium">
                  <!-- Ein Serientermin sieht sonst aus wie jeder andere — und
                       wer ihn ändert, ändert unversehens eine ganze Reihe. -->
                  <span
                    v-if="entry.item.event.seriesId"
                    aria-label="Wiederholt sich"
                    title="Wiederholt sich"
                    >↻</span
                  >
                  {{ entry.item.event.title }}
                </span>
                <span class="block truncate opacity-90">
                  {{ formatTime(entry.item.event.startsAt) }}
                  <template v-if="entry.item.event.location">
                    · {{ entry.item.event.location }}</template
                  >
                </span>
              </button>

              <!-- Zeitblock: die ganze Fläche zieht, die untere Kante ändert
                   die Grösse. `touch-none` ist der Punkt, an dem Ziehen auf
                   dem Telefon überhaupt erst funktioniert. -->
              <template v-else-if="entry.item.block">
                <button
                  class="size-full cursor-grab touch-none px-1.5 py-0.5 text-left"
                  :title="titleWithParent(entry.item.block.title, entry.item.block.parentTitle)"
                  @pointerdown="startDrag($event, entry.item.block, 'move')"
                  @click="emit('selectBlock', entry.item.block)"
                >
                  <span class="block truncate font-medium">{{ entry.item.block.title }}</span>
                  <span class="block truncate text-muted-foreground">
                    {{ formatTime(entry.item.start) }}–{{ formatTime(entry.item.end) }}
                  </span>
                  <span
                    v-if="entry.item.block.parentTitle"
                    class="block truncate text-muted-foreground"
                  >
                    {{ entry.item.block.parentTitle }}
                  </span>
                </button>
                <span
                  class="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize touch-none"
                  :aria-label="`${entry.item.block.title} verlängern`"
                  @pointerdown="startDrag($event, entry.item.block, 'resize')"
                />
              </template>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
