<script setup lang="ts">
import {
  DEFAULT_SHOP_TRIP_MINUTES,
  ISO_WEEKDAYS,
  WEEKDAY_SHORT_DE,
  describePlanSlot,
  shopTripTitle,
  type IsoWeekday,
  type PlanShopTripRequest,
  type ShopDto,
  type TaskDto,
} from '@planner/shared'
import { computed, ref, watch } from 'vue'
import { ApiError } from '@/api/client'
import { usePlanShopTrip, useTasks } from '@/api/queries'
import FormField from '@/components/FormField.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { showNotice } from '@/composables/useNotices'
import { undatedErrandSteps } from '@/lib/errand-step'
import ProcurementDialogFrame from './ProcurementDialogFrame.vue'
import {
  formatPlainDate,
  nextDateOnWeekdays,
  todayPlain,
  weekdayOfPlain,
} from './procurementFormat'

/**
 * «Einkauf einplanen»: ein Gang zu diesem Laden als Aufgabe — einmalig oder
 * im Wochenrhythmus («jeden Do, 17:30»).
 *
 * Der Tag von «Wann» ist bei «Wiederholen» immer angewählt; der Server
 * verlangt, dass das Datum auf einem der Wochentage liegt. Wählt man die
 * Tage zuerst, rückt «Wann» auf den nächsten gewählten Tag ab heute.
 *
 * Steht der Gang schon als Schritt ohne Datum in einer Aufgabe, ist unter
 * «Wofür» dieser Schritt vorgewählt: Er bekommt den Tag, statt dass ein zweiter
 * Gang entsteht. Ein wiederholter Einkauf ist immer ein eigener.
 */
const props = defineProps<{ shop: ShopDto }>()
const emit = defineEmits<{ close: [] }>()

const plan = usePlanShopTrip()

const today = todayPlain()
const date = ref(today)
const time = ref('')
type RepeatMode = 'off' | 'weekly' | 'every'
const repeat = ref<RepeatMode>('off')
const intervalWeeks = ref('2')
const weekdays = ref<IsoWeekday[]>([weekdayOfPlain(today)])

const atPlace = useTasks(() => ({
  placeId: props.shop.id,
  includeCompleted: false,
  limit: 200,
}))
const steps = computed(() => undatedErrandSteps(atPlace.data.value?.items ?? [], props.shop.id))
const OWN_TRIP = 'eigener'
/** `null` = noch nichts gewählt: Dann gilt der erste Schritt. */
const purpose = ref<string | null>(null)
const step = computed<TaskDto | null>(() => {
  if (repeat.value !== 'off' || purpose.value === OWN_TRIP) return null
  return steps.value.find((entry) => entry.id === purpose.value) ?? steps.value[0] ?? null
})

/** Die Dauer folgt dem Schritt, bis man sie selbst setzt. */
const ownMinutes = ref<string | null>(null)
const minutes = computed({
  get: () =>
    ownMinutes.value ??
    String(
      step.value?.estimatedDurationMinutes ??
        props.shop.defaultMinutes ??
        DEFAULT_SHOP_TRIP_MINUTES,
    ),
  set: (value: string) => (ownMinutes.value = value),
})

const error = ref('')
const fieldErrors = ref<Record<string, string>>({})

const dateWeekday = computed(() => (date.value ? weekdayOfPlain(date.value) : null))

/** Hat man «Wann» selbst gesetzt? Bis dahin folgt es den gewählten Tagen. */
const dateTouched = ref(false)
/** Die Tage sind noch die Vorgabe (heute) und nicht bewusst gewählt. */
const daysDefault = ref(true)

/*
 * Der Tag von «Wann» gehört immer dazu. Solange die Tage nur die Vorgabe
 * sind, **ersetzt** er sie: wer am Dienstag «Wann» auf Donnerstag stellt,
 * meint «jeden Do», nicht «jeden Di, Do».
 */
watch(dateWeekday, (weekday) => {
  if (!weekday) return
  if (daysDefault.value) {
    weekdays.value = [weekday]
  } else if (!weekdays.value.includes(weekday)) {
    weekdays.value = [...weekdays.value, weekday].sort((a, b) => a - b)
  }
})

function toggled(days: readonly IsoWeekday[], weekday: IsoWeekday): IsoWeekday[] {
  const next = days.includes(weekday) ? days.filter((d) => d !== weekday) : [...days, weekday]
  return next.sort((a, b) => a - b)
}

/**
 * Wer die Tage wählt, bevor er das Datum anfasst, will den nächsten davon:
 * «Wann» rückt dann auf den nächsten gewählten Tag ab heute. Ein bewusst
 * gesetztes Datum bleibt stehen, und sein Tag lässt sich nicht abwählen.
 */
function toggleWeekday(weekday: IsoWeekday): void {
  if (!dateTouched.value) {
    const next = daysDefault.value ? [weekday] : toggled(weekdays.value, weekday)
    if (next.length === 0) return
    daysDefault.value = false
    weekdays.value = next
    date.value = nextDateOnWeekdays(today, next)
    return
  }
  if (weekday === dateWeekday.value) return
  weekdays.value = toggled(weekdays.value, weekday)
  daysDefault.value = false
}

const interval = computed(() =>
  repeat.value === 'weekly' ? 1 : Math.max(1, Math.min(8, Number(intervalWeeks.value) || 1)),
)
const duration = computed(() => Number(minutes.value))

const summary = computed(() => {
  if (!date.value) return ''
  const when = `${formatPlainDate(date.value)}${time.value ? `, ${time.value}` : ''}`
  if (repeat.value === 'off') return `Einmal am ${when}`
  return `Ab ${when}, ${describePlanSlot(
    {
      weekdays: weekdays.value,
      startTime: time.value || null,
      durationMinutes: duration.value,
    },
    interval.value,
  )}`
})

async function submit(): Promise<void> {
  error.value = ''
  fieldErrors.value = {}
  if (!date.value) {
    fieldErrors.value = { date: 'Wann soll es sein?' }
    return
  }
  if (!Number.isInteger(duration.value) || duration.value < 5 || duration.value > 1440) {
    fieldErrors.value = { durationMinutes: 'Die Dauer liegt zwischen 5 und 1440 Minuten.' }
    return
  }
  const body: PlanShopTripRequest = {
    date: date.value,
    startTime: time.value || null,
    durationMinutes: duration.value,
    repeat:
      repeat.value === 'off'
        ? null
        : { weekdays: [...weekdays.value], intervalWeeks: interval.value },
    ...(step.value ? { stepId: step.value.id } : {}),
  }
  // Vor dem Senden: Danach hat der Schritt ein Datum und fällt aus der Auswahl.
  const title = step.value?.title ?? shopTripTitle(props.shop.name)
  const text = `${title} · ${summary.value}`
  try {
    await plan.mutateAsync({ shopId: props.shop.id, body })
    showNotice('Einkauf eingeplant', text)
    emit('close')
  } catch (cause) {
    const apiError = cause as { message?: string; fieldErrors?: Record<string, string> }
    fieldErrors.value = apiError.fieldErrors ?? {}
    error.value = apiError.message ?? 'Das Einplanen hat nicht geklappt.'
    if (cause instanceof ApiError && cause.code === 'STEP_NOT_PLANNABLE') void atPlace.refetch()
  }
}

const SELECT =
  'flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm max-md:h-11 max-md:text-base'
</script>

<template>
  <ProcurementDialogFrame
    title="Einkauf einplanen"
    :subtitle="shop.name"
    narrow
    testid="plan-trip-dialog"
    @close="emit('close')"
  >
    <form id="plan-trip-form" class="space-y-4" @submit.prevent="submit">
      <FormField v-if="steps.length > 0 && repeat === 'off'" id="trip-purpose" label="Wofür">
        <select
          id="trip-purpose"
          :value="step?.id ?? OWN_TRIP"
          :class="SELECT"
          @change="purpose = ($event.target as HTMLSelectElement).value"
        >
          <option v-for="entry in steps" :key="entry.id" :value="entry.id">
            {{ entry.parent?.title }}: {{ entry.title }}
          </option>
          <option :value="OWN_TRIP">Eigener Einkauf</option>
        </select>
      </FormField>
      <div class="grid grid-cols-2 gap-3">
        <FormField id="trip-date" label="Wann" :error="fieldErrors.date">
          <Input
            id="trip-date"
            v-model="date"
            type="date"
            :invalid="Boolean(fieldErrors.date)"
            @update:model-value="dateTouched = true"
          />
        </FormField>
        <FormField id="trip-time" label="Uhrzeit" hint="optional" :error="fieldErrors.startTime">
          <Input id="trip-time" v-model="time" type="time" />
        </FormField>
      </div>
      <FormField id="trip-minutes" label="Dauer (Minuten)" :error="fieldErrors.durationMinutes">
        <Input
          id="trip-minutes"
          v-model="minutes"
          type="number"
          :invalid="Boolean(fieldErrors.durationMinutes)"
        />
      </FormField>

      <FormField id="trip-repeat" label="Wiederholen">
        <div class="flex flex-wrap gap-2">
          <select id="trip-repeat" v-model="repeat" :class="SELECT" class="w-auto flex-1">
            <option value="off">Aus</option>
            <option value="weekly">Jede Woche</option>
            <option value="every">Alle n Wochen</option>
          </select>
          <div v-if="repeat === 'every'" class="flex items-center gap-2">
            <span class="text-sm text-muted-foreground">alle</span>
            <Input
              id="trip-interval"
              v-model="intervalWeeks"
              type="number"
              class="w-16"
              aria-label="Anzahl Wochen"
            />
            <span class="text-sm text-muted-foreground">Wochen</span>
          </div>
        </div>
      </FormField>

      <div v-if="repeat !== 'off'" class="space-y-2">
        <p class="text-sm font-medium">Wochentage</p>
        <div class="flex flex-wrap gap-1.5" role="group" aria-label="Wochentage">
          <button
            v-for="weekday in ISO_WEEKDAYS"
            :key="weekday"
            type="button"
            class="size-11 rounded-full border text-sm pointer-fine:sm:size-10"
            :class="
              weekdays.includes(weekday)
                ? 'border-foreground bg-foreground text-background'
                : 'text-muted-foreground hover:bg-accent'
            "
            :aria-pressed="weekdays.includes(weekday)"
            :disabled="dateTouched && weekday === dateWeekday"
            :title="
              dateTouched && weekday === dateWeekday
                ? 'Der Tag von «Wann» gehört immer dazu'
                : undefined
            "
            @click="toggleWeekday(weekday)"
          >
            {{ WEEKDAY_SHORT_DE[weekday - 1] }}
          </button>
        </div>
      </div>

      <p v-if="summary" class="text-sm text-muted-foreground" data-testid="trip-summary">
        {{ summary }}
      </p>
      <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
    </form>

    <template #footer>
      <Button variant="ghost" @click="emit('close')">Abbrechen</Button>
      <Button
        type="submit"
        form="plan-trip-form"
        :loading="plan.isPending.value"
        :disabled="atPlace.isLoading.value"
      >
        Einplanen
      </Button>
    </template>
  </ProcurementDialogFrame>
</template>
