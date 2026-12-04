<script setup lang="ts">
import type { CapacitySlotDto } from '@planner/shared'
import { computed, ref, watch } from 'vue'
import { ApiError } from '@/api/client'
import { useGlobalCapacity, useSaveCapacity } from '@/api/queries'
import Button from '@/components/ui/Button.vue'

/**
 * Die Wochenstunden — eine Obergrenze je Wochentag für den ganzen Mandanten.
 *
 * **Leer heisst „keine Obergrenze", nicht „null Stunden".** Der Unterschied
 * entscheidet, ob überhaupt gewarnt wird: wer nichts einträgt, soll keine
 * Überlastung gemeldet bekommen; wer für den Sonntag ausdrücklich `0`
 * einträgt, dagegen schon. Deshalb ist das Feld leer und nicht `0`, solange
 * nichts hinterlegt ist — eine Null wäre eine Aussage, die niemand getroffen
 * hat.
 */
defineProps<{
  /** Nur lesen — wer im Mandanten nur lesen darf, sieht die Werte ohne Knöpfe. */
  readonly?: boolean
}>()

const WEEKDAYS = [
  { weekday: 1, label: 'Montag' },
  { weekday: 2, label: 'Dienstag' },
  { weekday: 3, label: 'Mittwoch' },
  { weekday: 4, label: 'Donnerstag' },
  { weekday: 5, label: 'Freitag' },
  { weekday: 6, label: 'Samstag' },
  { weekday: 7, label: 'Sonntag' },
]

const capacity = useGlobalCapacity()
const save = useSaveCapacity()

const profile = computed(() => capacity.data.value)
const isPending = computed(() => capacity.isPending.value)

/** Stunden als Text je Wochentag; leer = kein Eintrag. */
const hours = ref<Record<number, string>>({})
const error = ref('')
const saved = ref(false)

watch(
  profile,
  (next) => {
    const map: Record<number, string> = {}
    for (const day of WEEKDAYS) map[day.weekday] = ''
    for (const slot of next?.slots ?? []) {
      map[slot.weekday] = String(Math.round((slot.minutes / 60) * 100) / 100)
    }
    hours.value = map
  },
  { immediate: true },
)

const total = computed(() =>
  WEEKDAYS.reduce((sum, day) => sum + (Number(hours.value[day.weekday]) || 0), 0),
)

async function submit(): Promise<void> {
  error.value = ''
  saved.value = false

  const slots: CapacitySlotDto[] = []
  for (const day of WEEKDAYS) {
    const raw = (hours.value[day.weekday] ?? '').trim()
    // Leer heisst „nicht hinterlegt" und wird nicht mitgeschickt; eine
    // ausdrückliche 0 dagegen schon.
    if (raw === '') continue
    const value = Number(raw.replace(',', '.'))
    if (!Number.isFinite(value) || value < 0 || value > 24) {
      error.value = `„${day.label}": bitte eine Zahl zwischen 0 und 24 eintragen.`
      return
    }
    slots.push({ weekday: day.weekday, minutes: Math.round(value * 60) })
  }

  try {
    await save.mutateAsync({ slots })
    saved.value = true
  } catch (caught) {
    error.value =
      caught instanceof ApiError ? caught.message : 'Die Kapazität liess sich nicht speichern.'
  }
}

async function clearAll(): Promise<void> {
  for (const day of WEEKDAYS) hours.value[day.weekday] = ''
  await submit()
}
</script>

<template>
  <div class="space-y-3">
    <p v-if="isPending" class="text-sm text-muted-foreground">Wird geladen …</p>

    <template v-else>
      <div class="flex flex-wrap gap-2">
        <label
          v-for="day in WEEKDAYS"
          :key="day.weekday"
          class="flex w-20 flex-col gap-1 text-xs text-muted-foreground"
        >
          {{ day.label.slice(0, 2) }}
          <input
            v-model="hours[day.weekday]"
            type="number"
            min="0"
            max="24"
            step="0.25"
            inputmode="decimal"
            placeholder="—"
            :readonly="readonly"
            class="h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
            :aria-label="`${day.label}, Stunden`"
          />
        </label>
      </div>

      <p class="text-xs text-muted-foreground">
        Stunden je Wochentag. <strong>Leer heisst „keine Obergrenze"</strong> — dann wird an diesem
        Tag nicht gewarnt. Eine ausdrückliche <code>0</code> heisst dagegen „an diesem Tag nichts",
        und dort warnt schon der erste Termin.
        <template v-if="total > 0"> Macht {{ Math.round(total * 10) / 10 }} h die Woche.</template>
      </p>

      <div v-if="!readonly" class="flex flex-wrap items-center gap-2">
        <Button size="sm" :loading="save.isPending.value" @click="submit">Speichern</Button>
        <Button size="sm" variant="ghost" @click="clearAll">Alles leeren</Button>
        <span v-if="saved" class="text-xs text-muted-foreground">Gespeichert.</span>
        <span v-if="error" class="text-xs text-destructive">{{ error }}</span>
      </div>
    </template>
  </div>
</template>
