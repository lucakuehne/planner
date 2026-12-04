<script setup lang="ts">
import {
  APP_TIMEZONE,
  describeRecurrence,
  endOfLocalDayExclusive,
  formatRecurrenceRule,
  MAX_SERIES_OCCURRENCES,
  nextOccurrences,
  RRULE_WEEKDAYS,
  type PlainDate,
  type RecurrenceEndDto,
  type RecurrenceInputDto,
  type RecurrenceRuleDto,
  type RruleWeekday,
} from '@planner/shared'
import { computed } from 'vue'
import { formatDate } from '@/composables/useFormat'

/**
 * Der Wiederholungs-Editor.
 *
 * **Er bietet nur an, was auch berechnet werden kann.** Kein Textfeld für eine
 * RRULE: das wäre eine Einladung, Angaben einzutippen, die die Anwendung nicht
 * expandieren kann, und die Absage käme erst vom Server. Hier gibt es
 * stattdessen Auswahlfelder, und alles, was darin steht, geht.
 *
 * Darunter steht der Satz in Klartext — „monatlich am letzten Freitag". Das
 * ist die eigentliche Kontrolle: wer seine Absicht dort wiedererkennt, hat
 * richtig eingestellt. Der Satz kommt aus `@planner/shared`, also von
 * derselben Stelle, die die Regel später auch auswertet.
 */
const model = defineModel<RecurrenceInputDto | null>({ required: true })

const props = defineProps<{
  /** Der Tag des Termins — für „am Tag N des Monats" als Vorgabe. */
  anchorDate: string
  /** Die Uhrzeit des Termins, für die Vorschau. */
  anchorTime?: string
  /** Bei einer bestehenden Serie: nur mit „alle" wirksam. */
  disabled?: boolean
}>()

const WOCHENTAG_LABELS: Record<RruleWeekday, string> = {
  MO: 'Mo',
  TU: 'Di',
  WE: 'Mi',
  TH: 'Do',
  FR: 'Fr',
  SA: 'Sa',
  SU: 'So',
}

const FREQUENZEN = [
  { value: 'DAILY', label: 'täglich' },
  { value: 'WEEKLY', label: 'wöchentlich' },
  { value: 'MONTHLY', label: 'monatlich' },
  { value: 'YEARLY', label: 'jährlich' },
] as const

/** Der Wochentag des gewählten Datums, als Vorgabe für „wöchentlich". */
function weekdayOfAnchor(): RruleWeekday {
  const date = new Date(`${props.anchorDate || new Date().toISOString().slice(0, 10)}T12:00:00`)
  const index = (date.getDay() + 6) % 7
  return RRULE_WEEKDAYS[index] ?? 'MO'
}

const aktiv = computed({
  get: () => model.value !== null,
  set: (value: boolean) => {
    model.value = value
      ? {
          rule: {
            freq: 'WEEKLY',
            interval: 1,
            byDay: [{ weekday: weekdayOfAnchor(), nth: null }],
            byMonthDay: [],
            byMonth: [],
          },
          end: { kind: 'NEVER' },
        }
      : null
  },
})

const rule = computed<RecurrenceRuleDto>(
  () =>
    model.value?.rule ?? {
      freq: 'WEEKLY',
      interval: 1,
      byDay: [],
      byMonthDay: [],
      byMonth: [],
    },
)

function patchRule(patch: Partial<RecurrenceRuleDto>): void {
  if (!model.value) return
  model.value = { ...model.value, rule: { ...model.value.rule, ...patch } }
}

function patchEnd(end: RecurrenceEndDto): void {
  if (!model.value) return
  model.value = { ...model.value, end }
}

/**
 * Beim Wechsel der Häufigkeit werden die Angaben umgestellt, nicht bloss
 * stehen gelassen: `BYDAY=MO` bei „monatlich" hiesse jeden Montag im Monat,
 * und das hat niemand gemeint.
 */
function setFreq(freq: RecurrenceRuleDto['freq']): void {
  const tag = Number((props.anchorDate || '').slice(8)) || 1
  if (freq === 'WEEKLY') {
    patchRule({
      freq,
      byDay: [{ weekday: weekdayOfAnchor(), nth: null }],
      byMonthDay: [],
      byMonth: [],
    })
  } else if (freq === 'MONTHLY') {
    patchRule({ freq, byDay: [], byMonthDay: [tag], byMonth: [] })
  } else if (freq === 'YEARLY') {
    const monat = Number((props.anchorDate || '').slice(5, 7)) || 1
    patchRule({ freq, byDay: [], byMonthDay: [tag], byMonth: [monat] })
  } else {
    patchRule({ freq, byDay: [], byMonthDay: [], byMonth: [] })
  }
}

function toggleWeekday(day: RruleWeekday): void {
  const drin = rule.value.byDay.some((d) => d.weekday === day)
  const neu = drin
    ? rule.value.byDay.filter((d) => d.weekday !== day)
    : [...rule.value.byDay, { weekday: day, nth: null }]
  // Ganz ohne Wochentag wäre „wöchentlich" nicht mehr bestimmt — dann bliebe
  // nur der Wochentag des Ankers, und der steht nirgends sichtbar.
  if (neu.length === 0) return
  patchRule({ byDay: sortWeekdays(neu) })
}

function sortWeekdays(days: RecurrenceRuleDto['byDay']): RecurrenceRuleDto['byDay'] {
  return [...days].sort(
    (a, b) => RRULE_WEEKDAYS.indexOf(a.weekday) - RRULE_WEEKDAYS.indexOf(b.weekday),
  )
}

/** „am Tag N" oder „am zweiten Dienstag" — die zwei monatlichen Formen. */
const monatsform = computed({
  get: () => (rule.value.byDay.length > 0 ? 'weekday' : 'monthday'),
  set: (value: 'weekday' | 'monthday') => {
    const tag = Number((props.anchorDate || '').slice(8)) || 1
    if (value === 'weekday') {
      const woche = Math.min(4, Math.ceil(tag / 7))
      patchRule({ byDay: [{ weekday: weekdayOfAnchor(), nth: woche }], byMonthDay: [] })
    } else {
      patchRule({ byDay: [], byMonthDay: [tag] })
    }
  },
})

const endeArt = computed({
  get: () => model.value?.end.kind ?? 'NEVER',
  set: (value: RecurrenceEndDto['kind']) => {
    if (value === 'NEVER') patchEnd({ kind: 'NEVER' })
    else if (value === 'COUNT') patchEnd({ kind: 'COUNT', count: 10 })
    else patchEnd({ kind: 'UNTIL', lastDate: props.anchorDate })
  },
})

const anzahl = computed({
  get: () => (model.value?.end.kind === 'COUNT' ? model.value.end.count : 10),
  set: (value: number) =>
    patchEnd({ kind: 'COUNT', count: Math.max(1, Math.min(MAX_SERIES_OCCURRENCES, value)) }),
})

const letzterTag = computed({
  get: () => (model.value?.end.kind === 'UNTIL' ? model.value.end.lastDate : props.anchorDate),
  set: (value: string) => patchEnd({ kind: 'UNTIL', lastDate: value }),
})

/**
 * Der Klartext.
 *
 * Gerechnet aus denselben Bausteinen, die auch gespeichert werden — nicht aus
 * den Formularwerten. So kann der Satz nicht etwas anderes behaupten als das,
 * was der Server später bekommt.
 */
const klartext = computed(() =>
  model.value ? describeRecurrence(formatRecurrenceRule(rule.value)) : '',
)

const monatsTag = computed({
  get: () => rule.value.byMonthDay[0] ?? 1,
  set: (value: number) => patchRule({ byMonthDay: [Math.max(1, Math.min(31, value))] }),
})

/**
 * Die nächsten Termine — die eigentliche Probe aufs Exempel.
 *
 * Gerechnet mit **derselben** Funktion, die später der Server benutzt. Eine
 * Vorschau, die anders rechnet als der Kalender, verspricht Termine, die
 * hinterher woanders stehen — und das fiele erst Wochen später auf.
 */
const vorschau = computed<string[]>(() => {
  const tag = props.anchorDate
  if (!model.value || !tag) return []

  const anker = new Date(`${tag}T${props.anchorTime || '09:00'}:00`)
  if (Number.isNaN(anker.getTime())) return []

  const ende = model.value.end
  const serie = {
    id: 'vorschau',
    entityType: 'EVENT' as const,
    mode: 'RRULE' as const,
    rrule: formatRecurrenceRule(rule.value),
    anchorStartAt: anker,
    anchorEndAt: anker,
    anchorTimezone: model.value.timezone ?? APP_TIMEZONE,
    // „Nach N Terminen" begrenzt die Vorschau von selbst — die Grenze steht
    // hier noch nicht als Zeitpunkt fest, deshalb wird nur das Datum
    // ausgewertet.
    endsAt: ende.kind === 'UNTIL' ? endOfLocalDayExclusive(ende.lastDate as PlainDate) : null,
    afterCompletionCount: null,
    afterCompletionUnit: null,
    paddingBeforeMinutes: 0,
    paddingAfterMinutes: 0,
  }

  const wieviele = ende.kind === 'COUNT' ? Math.min(5, ende.count) : 5
  try {
    return nextOccurrences(serie, [], anker, wieviele, anker).map((o) => formatDate(o.startsAt))
  } catch {
    return []
  }
})
</script>

<template>
  <div class="space-y-3 rounded-lg border bg-muted/30 p-3">
    <label class="flex items-center gap-2 text-sm">
      <input v-model="aktiv" type="checkbox" class="size-4" :disabled="disabled" />
      Wiederholt sich
    </label>

    <template v-if="aktiv && model">
      <div class="flex flex-wrap items-end gap-3">
        <label class="text-sm">
          <span class="block text-xs text-muted-foreground">Rhythmus</span>
          <select
            :value="rule.freq"
            :disabled="disabled"
            class="mt-1 h-9 rounded-md border border-input bg-background px-2 text-sm"
            aria-label="Rhythmus"
            @change="
              setFreq(($event.target as HTMLSelectElement).value as RecurrenceRuleDto['freq'])
            "
          >
            <option v-for="f in FREQUENZEN" :key="f.value" :value="f.value">{{ f.label }}</option>
          </select>
        </label>

        <label class="text-sm">
          <span class="block text-xs text-muted-foreground">Alle</span>
          <input
            :value="rule.interval"
            type="number"
            min="1"
            max="99"
            :disabled="disabled"
            class="mt-1 h-9 w-20 rounded-md border border-input bg-background px-2 text-sm"
            aria-label="Abstand"
            @input="
              patchRule({
                interval: Math.max(1, Number(($event.target as HTMLInputElement).value) || 1),
              })
            "
          />
        </label>
      </div>

      <!-- Wöchentlich: die Wochentage. -->
      <div v-if="rule.freq === 'WEEKLY'" class="flex flex-wrap gap-1">
        <button
          v-for="day in RRULE_WEEKDAYS"
          :key="day"
          type="button"
          :disabled="disabled"
          class="h-8 w-10 rounded-md border text-xs transition-colors"
          :class="
            rule.byDay.some((d) => d.weekday === day)
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-input hover:bg-accent'
          "
          :aria-pressed="rule.byDay.some((d) => d.weekday === day)"
          @click="toggleWeekday(day)"
        >
          {{ WOCHENTAG_LABELS[day] }}
        </button>
      </div>

      <!-- Monatlich: Tag im Monat oder Wochentag mit Zähler. -->
      <div v-if="rule.freq === 'MONTHLY'" class="flex flex-wrap items-end gap-3">
        <label class="text-sm">
          <span class="block text-xs text-muted-foreground">Form</span>
          <select
            v-model="monatsform"
            :disabled="disabled"
            class="mt-1 h-9 rounded-md border border-input bg-background px-2 text-sm"
            aria-label="Monatliche Form"
          >
            <option value="monthday">am Tag im Monat</option>
            <option value="weekday">am Wochentag</option>
          </select>
        </label>

        <label v-if="monatsform === 'monthday'" class="text-sm">
          <span class="block text-xs text-muted-foreground">Tag</span>
          <input
            v-model.number="monatsTag"
            type="number"
            min="1"
            max="31"
            :disabled="disabled"
            class="mt-1 h-9 w-20 rounded-md border border-input bg-background px-2 text-sm"
            aria-label="Tag im Monat"
          />
        </label>

        <template v-else>
          <label class="text-sm">
            <span class="block text-xs text-muted-foreground">Welcher</span>
            <select
              :value="rule.byDay[0]?.nth ?? 1"
              :disabled="disabled"
              class="mt-1 h-9 rounded-md border border-input bg-background px-2 text-sm"
              aria-label="Welcher Wochentag"
              @change="
                patchRule({
                  byDay: [
                    {
                      weekday: rule.byDay[0]?.weekday ?? 'MO',
                      nth: Number(($event.target as HTMLSelectElement).value),
                    },
                  ],
                })
              "
            >
              <option :value="1">erster</option>
              <option :value="2">zweiter</option>
              <option :value="3">dritter</option>
              <option :value="4">vierter</option>
              <option :value="-1">letzter</option>
            </select>
          </label>
          <label class="text-sm">
            <span class="block text-xs text-muted-foreground">Wochentag</span>
            <select
              :value="rule.byDay[0]?.weekday ?? 'MO'"
              :disabled="disabled"
              class="mt-1 h-9 rounded-md border border-input bg-background px-2 text-sm"
              aria-label="Wochentag im Monat"
              @change="
                patchRule({
                  byDay: [
                    {
                      weekday: ($event.target as HTMLSelectElement).value as RruleWeekday,
                      nth: rule.byDay[0]?.nth ?? 1,
                    },
                  ],
                })
              "
            >
              <option v-for="day in RRULE_WEEKDAYS" :key="day" :value="day">
                {{ WOCHENTAG_LABELS[day] }}
              </option>
            </select>
          </label>
        </template>
      </div>

      <!-- Das Ende. -->
      <div class="flex flex-wrap items-end gap-3">
        <label class="text-sm">
          <span class="block text-xs text-muted-foreground">Endet</span>
          <select
            v-model="endeArt"
            :disabled="disabled"
            class="mt-1 h-9 rounded-md border border-input bg-background px-2 text-sm"
            aria-label="Ende der Wiederholung"
          >
            <option value="NEVER">nie</option>
            <option value="COUNT">nach Anzahl</option>
            <option value="UNTIL">an einem Datum</option>
          </select>
        </label>

        <label v-if="endeArt === 'COUNT'" class="text-sm">
          <span class="block text-xs text-muted-foreground">Termine</span>
          <input
            v-model.number="anzahl"
            type="number"
            min="1"
            :max="MAX_SERIES_OCCURRENCES"
            :disabled="disabled"
            class="mt-1 h-9 w-24 rounded-md border border-input bg-background px-2 text-sm"
            aria-label="Anzahl Termine"
          />
        </label>

        <label v-if="endeArt === 'UNTIL'" class="text-sm">
          <span class="block text-xs text-muted-foreground">Letzter Tag</span>
          <input
            v-model="letzterTag"
            type="date"
            :disabled="disabled"
            class="mt-1 h-9 rounded-md border border-input bg-background px-2 text-sm"
            aria-label="Letzter Tag"
          />
        </label>
      </div>

      <p class="text-xs text-muted-foreground">
        <strong class="font-medium text-foreground">{{ klartext }}</strong>
        <template v-if="vorschau.length">
          — nächste Termine: {{ vorschau.join(', ')
          }}<template v-if="model.end.kind !== 'COUNT' || model.end.count > vorschau.length"
            >…</template
          >
        </template>
        <template v-if="disabled">
          <br />Rhythmus und Ende lassen sich nur mit „Alle Termine der Serie" ändern.
        </template>
      </p>
    </template>
  </div>
</template>
