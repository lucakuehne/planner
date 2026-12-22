<script setup lang="ts">
import type { EventPrefill, DueChipDto, EventDto, PlainDate, TimeBlockDto } from '@planner/shared'
import { computed, ref, watch } from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import { useRoute } from 'vue-router'
import { ApiError } from '@/api/client'
import {
  useCalendarWindow,
  useCreateTimeBlock,
  useTags,
  useTask,
  useUpdateTimeBlock,
} from '@/api/queries'
import { qk } from '@/api/queryKeys'
import CalendarWarnings from '@/components/calendar/CalendarWarnings.vue'
import MonthGrid from '@/components/calendar/MonthGrid.vue'
import PlanningPanel from '@/components/calendar/PlanningPanel.vue'
import WeekGrid from '@/components/calendar/WeekGrid.vue'
import EventDialog from '@/components/event/EventDialog.vue'
import NewEntryButton from '@/components/layout/NewEntryButton.vue'
import ViewSwitch from '@/components/layout/ViewSwitch.vue'
import TaskDialog from '@/components/task/TaskDialog.vue'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import { formatFullDate, formatMonthYear } from '@/composables/useFormat'
import { useQueryState } from '@/composables/useQueryState'
import { TAGS_ENABLED } from '@/lib/features'
import type { Area } from '@/router/routes'

/**
 * Die Kalenderansicht — einmal für Termine, einmal für Aufgaben.
 *
 * Welche Objektart, entscheidet die Route. Die Trennung ist keine Spielerei:
 * stünde in der Seitenleiste „Aufgaben" und man sähe dieselben Termine wie
 * nebenan, wäre der Eintrag eine Beschriftung ohne Deckung. Im Terminbereich
 * zeigt der Kalender Termine mit Reisezeit-Puffer und Tagesauslastung, im
 * Aufgabenbereich Fälligkeiten und Zeitblöcke.
 *
 * Im Aufgabenbereich ist der Kalender zugleich der Ort zum Einplanen: daneben
 * steht „Zu planen", und eine Aufgabe von dort in eine Stunde gezogen bekommt
 * einen Zeitblock. Dafür gab es früher die eigene Ansicht „Planen" — eine
 * Woche mit einer Liste daneben, also dasselbe wie hier ein zweites Mal.
 */
type Raster = 'tag' | 'woche' | 'monat'
const RASTER: Raster[] = ['tag', 'woche', 'monat']
const RASTER_LABELS: Record<Raster, string> = { tag: 'Tag', woche: 'Woche', monat: 'Monat' }

const route = useRoute()
const { param, patch, current } = useQueryState()

const art = (route.meta.art ?? 'termine') as Area
const showsEvents = art === 'termine'

/** Lokales Datum als `YYYY-MM-DD` — nie über `toISOString()`, das ist UTC. */
function toPlainDate(date: Date): PlainDate {
  return date.toLocaleDateString('en-CA', { timeZone: 'Europe/Zurich' }) as PlainDate
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

/**
 * Raster und Ausschnitt leben in der Adresszeile, nicht daneben.
 *
 * Nur so überlebt „Aufgaben im März" ein Neuladen und lässt sich weitergeben.
 * Und nur so kann ein Klick in der Seitenleiste — der die Abfrage ersetzt,
 * ohne die Komponente neu aufzubauen — Anzeige und Adresse nicht
 * auseinanderlaufen lassen.
 */
// Auf dem Telefon beginnt der Kalender beim Tag: eine Woche mit sieben
// Spalten ist dort nicht lesbar. Wer umschaltet, behält seine Wahl. Sonst
// die Woche — auch bei den Aufgaben: dort wird aus „Zu planen“ in Stunden
// gezogen, und der Monat hat keine.
const narrow = window.matchMedia('(max-width: 767px)').matches
const raster = param<Raster>('raster', narrow ? 'tag' : 'woche')

/** Ein unbrauchbares Datum in der Adresse darf nicht still durchschlagen. */
function parseAnchor(value: unknown): Date {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = new Date(`${value}T12:00:00`)
    if (!Number.isNaN(parsed.getTime())) return parsed
  }
  return new Date()
}

const anchor = computed({
  get: () => parseAnchor(current('datum')),
  // Kein Datum in der Adresse heisst „heute" — das ist beim Weitergeben eines
  // Links auch die richtige Aussage.
  set: (value: Date) => patch({ datum: toPlainDate(value) }),
})

function goToToday(): void {
  patch({ datum: undefined })
}

/**
 * Das angezeigte Fenster.
 *
 * Die Monatsansicht zeigt volle Wochen, damit das Raster sieben Spalten hat —
 * deshalb reicht sie über den Monatsanfang und das Monatsende hinaus.
 */
const range = computed<{ from: PlainDate; to: PlainDate }>(() => {
  const date = anchor.value
  if (raster.value === 'tag') {
    return { from: toPlainDate(date), to: toPlainDate(date) }
  }
  if (raster.value === 'woche') {
    // Woche beginnt am Montag.
    const offset = (date.getDay() + 6) % 7
    const monday = addDays(date, -offset)
    return { from: toPlainDate(monday), to: toPlainDate(addDays(monday, 6)) }
  }
  const first = new Date(date.getFullYear(), date.getMonth(), 1)
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0)
  const gridStart = addDays(first, -((first.getDay() + 6) % 7))
  const gridEnd = addDays(last, (7 - ((last.getDay() + 6) % 7) - 1) % 7)
  return { from: toPlainDate(gridStart), to: toPlainDate(gridEnd) }
})

// Der Tagfilter der Seitenleiste muss hier ankommen. Ohne ihn zeigte
// „Tag Haushalt → Termine → Kalender" still alle Termine — kein Absturz,
// kein Typfehler, nur eine falsche Antwort.
const tagId = computed(() => (route.query.tag as string) ?? '')

const calendar = useCalendarWindow(
  () => range.value.from,
  () => range.value.to,
  () => (tagId.value ? [tagId.value] : undefined),
)

const tags = useTags(TAGS_ENABLED)
const activeTag = computed(() => (tags.data.value ?? []).find((tag) => tag.id === tagId.value))

const heading = computed(() => {
  if (raster.value === 'tag') return formatFullDate(`${range.value.from}T12:00:00`)
  if (raster.value === 'monat') return formatMonthYear(anchor.value)
  // Eine Woche über den Monatswechsel gehört zu zwei Monaten. Den des Ankers
  // zu nennen wäre bei „30. – 5." schlicht falsch.
  const from = `${range.value.from}T12:00:00`
  const to = `${range.value.to}T12:00:00`
  const sameMonth = range.value.from.slice(0, 7) === range.value.to.slice(0, 7)
  return sameMonth
    ? `${Number(range.value.from.slice(8))}. – ${Number(range.value.to.slice(8))}. ${formatMonthYear(from)}`
    : `${Number(range.value.from.slice(8))}. ${formatMonthYear(from)} – ${Number(range.value.to.slice(8))}. ${formatMonthYear(to)}`
})

// Sendungen stehen in beiden Bereichen im Raster (siehe `WeekGrid`) — ein
// Zeitraum mit einem erwarteten Paket ist also nicht «leer».
const visibleCount = computed(
  () =>
    (showsEvents
      ? (calendar.data.value?.events ?? []).length
      : (calendar.data.value?.dueChips ?? []).length +
        (calendar.data.value?.timeBlocks ?? []).length) +
    (calendar.data.value?.shipmentChips ?? []).length,
)

/**
 * Einen Zeitblock verschieben oder in der Grösse ändern.
 *
 * Beides ist dieselbe Operation — sie setzt Anfang und Ende neu.
 */
const updateBlock = useUpdateTimeBlock()

async function moveBlock(change: { id: string; startsAt: string; endsAt: string }): Promise<void> {
  try {
    await updateBlock.mutateAsync(change)
  } catch (caught) {
    error.value =
      caught instanceof ApiError ? caught.message : 'Der Zeitblock liess sich nicht verschieben.'
  }
}

/**
 * Ein Klick auf einen Block öffnet die Aufgabe dahinter.
 *
 * Ein Block an einer Serieninstanz hat keine Aufgabe — dort gibt es nichts
 * zu öffnen, und `null` als Id hiesse für den Dialog „neue Aufgabe".
 */
function openBlock(block: TimeBlockDto): void {
  if (block.taskId) openTaskById(block.taskId)
}

/**
 * Eine Aufgabe aus „Zu planen" in eine Stunde gezogen.
 *
 * Danach verschwindet sie aus der Liste und ihr Block steht im Raster: die
 * Mutation macht Aufgaben und Kalender gleichermassen ungültig.
 *
 * Bis die Liste neu geladen ist, stünde die Aufgabe aber noch darin — und ein
 * zweiter Zug legte einen zweiten Block an. Deshalb blendet die Liste sie aus,
 * solange das Anlegen und das Nachladen der Aufgaben laufen. Schlägt das
 * Anlegen fehl, taucht sie wieder auf.
 */
const createBlock = useCreateTimeBlock()
const queryClient = useQueryClient()
const planningTaskIds = ref<string[]>([])

async function planTask(block: {
  taskId: string
  startsAt: string
  endsAt: string
}): Promise<void> {
  error.value = ''
  planningTaskIds.value = [...planningTaskIds.value, block.taskId]
  try {
    await createBlock.mutateAsync(block)
    // Wartet auf das Nachladen, das die Mutation schon angestossen hat, statt
    // es abzubrechen und neu zu starten.
    await queryClient.invalidateQueries({ queryKey: qk.tasks.all }, { cancelRefetch: false })
  } catch (caught) {
    error.value =
      caught instanceof ApiError ? caught.message : 'Der Zeitblock liess sich nicht anlegen.'
  } finally {
    planningTaskIds.value = planningTaskIds.value.filter((id) => id !== block.taskId)
  }
}

const error = ref('')

function step(direction: -1 | 1): void {
  const days = raster.value === 'tag' ? 1 : raster.value === 'woche' ? 7 : 0
  if (days > 0) {
    anchor.value = addDays(anchor.value, direction * days)
    return
  }
  anchor.value = new Date(anchor.value.getFullYear(), anchor.value.getMonth() + direction, 1)
}

// ── Dialoge ─────────────────────────────────────────────────────────────────

const editingEvent = ref<EventDto | null>(null)
const prefill = ref<EventPrefill | null>(null)
const eventDialogOpen = ref(false)

function openEvent(event: EventDto): void {
  editingEvent.value = event
  prefill.value = null
  eventDialogOpen.value = true
}
function newEventAt(date: PlainDate): void {
  editingEvent.value = null
  // Wer sichtbar nach einem Tag gefiltert hat, erwartet den neuen Termin
  // auch unter diesem Tag — sonst verschwände er nach dem Speichern sofort
  // aus dem Bild.
  // `day` und nicht `startDate`: das wäre das Datum eines ganztägigen
  // Termins. Der Klick meint „dieser Tag, Uhrzeit offen".
  prefill.value = { day: date, ...(tagId.value ? { tagIds: [tagId.value] } : {}) }
  eventDialogOpen.value = true
}
function openDay(date: PlainDate): void {
  // Beide Werte in einem Zug: `useQueryState` sammelt sie, sonst verschluckte
  // die zweite Änderung die erste.
  patch({ datum: date, raster: 'tag' })
}

/**
 * Ein Fälligkeits-Chip trägt nur eine Handvoll Felder; für den Dialog wird
 * die volle Aufgabe gebraucht. Der Dialog öffnet deshalb erst, wenn sie da
 * ist — sonst blitzte kurz das Anlegen-Formular auf, weil er `null` als
 * „neue Aufgabe" liest.
 */
const selectedTaskId = ref<string | null>(null)
const selectedTask = useTask(selectedTaskId)
const taskDialogOpen = ref(false)

watch(
  () => selectedTask.data.value,
  (task) => {
    if (task && task.id === selectedTaskId.value) taskDialogOpen.value = true
  },
)

function openTaskById(taskId: string): void {
  selectedTaskId.value = taskId
  if (selectedTask.data.value?.id === taskId) taskDialogOpen.value = true
}
function openTask(chip: DueChipDto): void {
  openTaskById(chip.taskId)
}
function closeTask(): void {
  taskDialogOpen.value = false
  selectedTaskId.value = null
}
</script>

<template>
  <div class="px-4 py-6 sm:py-8">
    <header class="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" aria-label="Zurück" @click="step(-1)">‹</Button>
        <Button variant="outline" size="sm" @click="goToToday">Heute</Button>
        <Button variant="outline" size="sm" aria-label="Weiter" @click="step(1)">›</Button>
        <h1 class="ml-2 text-lg font-semibold tracking-tight">{{ heading }}</h1>
        <span v-if="activeTag" class="flex items-center gap-1.5 text-sm text-muted-foreground">
          <span
            class="size-2.5 rounded-full"
            :style="{ backgroundColor: activeTag.color }"
            aria-hidden="true"
          />
          {{ activeTag.name }}
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <!-- Aussen die Ansicht, innen das Raster: der Umschalter sitzt in
             beiden Ansichten an derselben Stelle, Tag/Woche/Monat gibt es nur
             hier. -->
        <ViewSwitch :art="art" />

        <div class="ml-2 flex rounded-md border p-0.5 text-sm">
          <button
            v-for="option in RASTER"
            :key="option"
            class="rounded px-2.5 py-1 max-md:min-h-10 max-md:px-3"
            :class="raster === option ? 'bg-accent font-medium' : 'text-muted-foreground'"
            @click="raster = option"
          >
            {{ RASTER_LABELS[option] }}
          </button>
        </div>

        <!-- Der Anker, nicht `range.from`: im Monatsraster beginnt das Gitter
             mit vollen Wochen und damit oft im Vormonat. «+ Neu» öffnet das
             Diktat; ein Termin unter «Manuell» übernimmt den Anker-Tag. -->
        <NewEntryButton :context="{ tagId: tagId || null, day: toPlainDate(anchor) }" />
      </div>
    </header>

    <!-- Der Kalender kann nur zeigen, was ein Datum hat. Das gehört
         dauerhaft dabei, nicht nur im Leerzustand: eine Ansicht, die still
         die Hälfte weglässt, ist schlimmer als eine leere. -->
    <p class="mb-3 space-x-1 text-xs text-muted-foreground">
      <span v-if="!showsEvents">
        Oben stehen die Deadlines, im Stundenraster die Zeitblöcke. Aufgaben ohne Zeitblock stehen
        unter „Zu planen" — zieh eine davon in eine Stunde, um sie einzuplanen.
      </span>
      <span v-if="!calendar.isPending.value && visibleCount === 0">
        {{
          showsEvents
            ? 'In diesem Zeitraum steht kein Termin an.'
            : 'In diesem Zeitraum ist keine Aufgabe fällig.'
        }}
      </span>
    </p>

    <Alert v-if="error" variant="destructive" class="mb-3">{{ error }}</Alert>

    <CalendarWarnings :data="calendar.data.value" />

    <!-- Im Aufgabenbereich steht „Zu planen" neben dem Raster, auf dem
         Telefon darunter. Im Terminbereich gibt es das nicht: einen Termin
         plant man nicht ein, er hat seine Zeit schon. -->
    <div class="flex flex-col gap-3 md:flex-row md:items-start">
      <Card class="min-w-0 flex-1 overflow-hidden">
        <p
          v-if="calendar.isPending.value"
          class="px-4 py-10 text-center text-sm text-muted-foreground"
        >
          Wird geladen …
        </p>
        <template v-else>
          <MonthGrid
            v-if="raster === 'monat'"
            :data="calendar.data.value"
            :from="range.from"
            :to="range.to"
            :month="anchor.getMonth() + 1"
            :art="art"
            @select-event="openEvent"
            @select-task="openTask"
            @select-day="openDay"
          />
          <WeekGrid
            v-else
            :data="calendar.data.value"
            :from="range.from"
            :to="range.to"
            :art="art"
            @select-event="openEvent"
            @select-task="openTask"
            @select-block="openBlock"
            @move-block="moveBlock"
            @select-slot="(slot) => newEventAt(slot.date)"
          />
        </template>
      </Card>

      <PlanningPanel
        v-if="!showsEvents"
        :tag-id="tagId"
        :plannable="raster !== 'monat'"
        :hidden-task-ids="planningTaskIds"
        @select="(task) => openTaskById(task.id)"
        @plan="planTask"
        @switch-to-week="raster = 'woche'"
      />
    </div>

    <EventDialog
      :open="eventDialogOpen"
      :event="editingEvent"
      :prefill="prefill"
      @close="eventDialogOpen = false"
      @saved="eventDialogOpen = false"
    />

    <TaskDialog
      :open="taskDialogOpen"
      :task="selectedTask.data.value ?? null"
      @close="closeTask"
      @saved="closeTask"
    />
  </div>
</template>

<style scoped>
/* Der Titel „März 2026" soll sich nicht in die Werkzeugzeile drängen. */
h1 {
  min-width: 10rem;
}
</style>
