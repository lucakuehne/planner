<script setup lang="ts">
import {
  DICTATION_SAMPLE_DAYS,
  type DictationSampleDays,
  type UpdateUserSettingsRequest,
} from '@planner/shared'
import { computed, nextTick, ref, useId, watch } from 'vue'
import { ApiError } from '@/api/client'
import {
  fetchDictationSampleExport,
  useDeleteDictationSamples,
  useDictationSampleList,
  useSettings,
  useUpdateSettings,
} from '@/api/queries'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import { useDictationSamples } from '@/composables/useDictationSamples'
import DictationSampleItem from './DictationSampleItem.vue'

/**
 * Diktate zum Verbessern aufbewahren (`docs/entwurf-mehrteilige-aufgaben.md`,
 * 9): Schalter (standardmässig ein), Frist und die eigenen aufbewahrten
 * Diktate. Andere Personen, auch Verwalter, sehen sie nicht.
 */
const settings = useSettings()
const update = useUpdateSettings()
const list = useDictationSampleList()
const remove = useDeleteDictationSamples()
const samples = useDictationSamples()

type Asking =
  | { kind: 'SWITCHED_OFF' }
  | { kind: 'DELETE_ALL' }
  /** Eine kürzere Frist löscht auch schon Aufbewahrtes; gespeichert erst nach dem Ja. */
  | { kind: 'SHORTER'; days: DictationSampleDays }

const hintId = useId()
const error = ref('')
const listOpen = ref(false)
const asking = ref<Asking | null>(null)
const exporting = ref(false)
const deleting = ref(false)

const switchEl = ref<HTMLInputElement | null>(null)
const daysEl = ref<HTMLSelectElement | null>(null)
const cancelButton = ref<{ $el: HTMLElement } | null>(null)
const deleteAllButton = ref<{ $el: HTMLElement } | null>(null)
const listButton = ref<{ $el: HTMLElement } | null>(null)

/** `null`: unbekannt (lädt noch oder nicht abrufbar), nicht «keine». */
const total = computed(() => list.data.value?.pages[0]?.total ?? null)
const evalCases = computed(() => list.data.value?.pages[0]?.evalCases ?? 0)
const items = computed(() => list.data.value?.pages.flatMap((page) => page.items) ?? [])

const question = computed(() => {
  const n = total.value
  switch (asking.value?.kind) {
    case 'SWITCHED_OFF': {
      const what =
        n === null
          ? 'die vorhandenen Diktate'
          : n === 1
            ? 'das vorhandene Diktat'
            : `die vorhandenen ${n} Diktate`
      const days = settings.data.value?.dictationSampleDays
      return `Auch ${what} endgültig löschen, samt «Behalten» und Messfällen? Sonst gilt dafür weiter die Frist von ${days} Tagen.`
    }
    case 'DELETE_ALL':
      return n === 1
        ? 'Das aufbewahrte Diktat endgültig löschen?'
        : `Alle ${n} aufbewahrten Diktate endgültig löschen, auch «Behalten» und Messfälle?`
    case 'SHORTER':
      return `Diktate, die älter als ${asking.value.days} Tage sind, werden dann gelöscht, ausser «Behalten» und Messfälle. Frist ändern?`
    default:
      return ''
  }
})

function ask(next: Asking): void {
  asking.value = next
  void nextTick(() => cancelButton.value?.$el.focus())
}

/** Rückfrage weg, weil sie sich erledigt hat; der Fokus bleibt, wo er ist. */
function dropQuestion(): void {
  if (asking.value?.kind === 'SHORTER') resetDays()
  asking.value = null
}

/** Rückfrage zu; der Fokus kehrt zum Auslöser zurück. */
function closeQuestion(): void {
  const kind = asking.value?.kind
  dropQuestion()
  void nextTick(() => {
    if (kind === 'SWITCHED_OFF') switchEl.value?.focus()
    else if (kind === 'SHORTER') daysEl.value?.focus()
    else (deleteAllButton.value ?? listButton.value)?.$el.focus()
  })
}

// Weniger Diktate: Die Zeile oder Rückfrage mit dem Fokus ist vielleicht weg.
watch(total, async (now, before) => {
  if (now === 0) dropQuestion()
  if (now === null || before === null || now >= before) return
  await nextTick()
  if (document.activeElement === document.body) {
    listButton.value?.$el.focus({ preventScroll: true })
  }
})

async function run(action: () => Promise<unknown>): Promise<boolean> {
  error.value = ''
  try {
    await action()
    return true
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
    return false
  }
}

const save = (patch: UpdateUserSettingsRequest) => run(() => update.mutateAsync(patch))

// Während des Speicherns nicht `disabled`: Das nähme Kästchen und Auswahl den Fokus.
async function toggle(event: Event): Promise<void> {
  const box = event.target as HTMLInputElement
  const enabled = box.checked
  if (update.isPending.value || !(await save({ dictationSamplesEnabled: enabled }))) {
    box.checked = !enabled
    return
  }
  dropQuestion()
  if (enabled) return
  // Noch nicht Gesendetes soll auch nicht mehr hinaus.
  await samples.dropUnflagged()
  await list.refetch()
  // Unbekannt, ob es welche gibt: lieber fragen.
  if (total.value !== 0) ask({ kind: 'SWITCHED_OFF' })
}

/** Das Auswahlfeld zeigt wieder die gespeicherte Frist. */
function resetDays(): void {
  const saved = settings.data.value?.dictationSampleDays
  if (daysEl.value && saved !== undefined) daysEl.value.value = String(saved)
}

async function saveDays(days: DictationSampleDays): Promise<void> {
  if (!(await save({ dictationSampleDays: days }))) resetDays()
}

async function changeDays(event: Event): Promise<void> {
  const days = Number((event.target as HTMLSelectElement).value) as DictationSampleDays
  const saved = settings.data.value?.dictationSampleDays
  if (saved === undefined || update.isPending.value) return resetDays()
  if (days < saved && total.value !== 0) return ask({ kind: 'SHORTER', days })
  if (asking.value?.kind === 'SHORTER') asking.value = null
  if (days !== saved) await saveDays(days)
}

async function confirm(): Promise<void> {
  const current = asking.value
  if (!current) return
  if (current.kind === 'SHORTER') {
    await saveDays(current.days)
    // Der gespeicherte Wert steht schon im Feld; `resetDays` darin ändert nichts mehr.
    closeQuestion()
    return
  }
  deleting.value = true
  const done = await run(async () => {
    // Zuerst den Postausgang: Sonst käme danach noch etwas Wartendes an.
    await samples.dropAll()
    await remove.mutateAsync(null)
  })
  deleting.value = false
  if (!done) return
  asking.value = null
  void nextTick(() => listButton.value?.$el.focus())
}

async function download(): Promise<void> {
  exporting.value = true
  await run(async () => {
    const data = await fetchDictationSampleExport()
    const url = URL.createObjectURL(
      new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: 'application/json' }),
    )
    const link = document.createElement('a')
    link.href = url
    link.download = 'dataset.local.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  })
  exporting.value = false
}
</script>

<template>
  <div class="space-y-3 text-sm" data-testid="dictation-samples">
    <Alert v-if="error" variant="destructive">{{ error }}</Alert>

    <template v-if="settings.data.value">
      <div>
        <!-- Der Hinweis steht ausserhalb des Labels: Ein Tipp darauf schaltet nichts um. -->
        <label class="flex items-start gap-3">
          <input
            ref="switchEl"
            type="checkbox"
            class="mt-0.5 size-5 shrink-0"
            :checked="settings.data.value.dictationSamplesEnabled"
            :aria-describedby="hintId"
            @change="toggle"
          />
          Diktate zum Verbessern aufbewahren
        </label>
        <p :id="hintId" class="pl-8 text-xs text-muted-foreground">
          Gespeichert werden der ganze Text, der Vorschlag der KI, was du daraus übernommen,
          geändert oder verworfen hast, und der Zeitpunkt, nicht aber der Ton. Das geschieht auf
          deinem eigenen Server, sobald du ein Diktat übernimmst oder verwirfst, auch bei «Antwort
          sagen». Nach {{ settings.data.value.dictationSampleDays }} Tagen wird es automatisch
          gelöscht, ausser du wählst «Behalten» oder markierst es als Messfall. Nur du siehst es in
          der App; eine Sicherung der Datenbank enthält es mit. Ausgeschaltet wird nichts
          gespeichert, ausser du tippst in der Prüfliste auf «Schlecht erkannt – aufbewahren».
        </p>
      </div>
      <label class="flex flex-wrap items-center gap-2 pl-8">
        Löschen nach
        <select
          ref="daysEl"
          class="h-10 rounded-md border border-input bg-background px-2 text-base sm:text-sm"
          :value="settings.data.value.dictationSampleDays"
          @change="changeDays"
        >
          <option v-for="days in DICTATION_SAMPLE_DAYS" :key="days" :value="days">
            {{ days }} Tagen
          </option>
        </select>
      </label>
    </template>
    <p v-else-if="settings.isError.value" class="text-muted-foreground">
      Die Einstellung lässt sich gerade nicht abrufen.
    </p>

    <div v-if="asking" class="space-y-2 rounded-md border p-3" role="alert">
      <p>{{ question }}</p>
      <div class="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="destructive"
          :loading="deleting || update.isPending.value"
          @click="confirm"
        >
          {{ asking.kind === 'SHORTER' ? 'Frist ändern' : 'Löschen' }}
        </Button>
        <Button
          ref="cancelButton"
          size="sm"
          variant="ghost"
          :disabled="deleting || update.isPending.value"
          @click="closeQuestion"
        >
          {{ asking.kind === 'SWITCHED_OFF' ? 'Nicht löschen' : 'Abbrechen' }}
        </Button>
      </div>
    </div>

    <div class="space-y-2 border-t pt-3">
      <div class="flex flex-wrap items-center gap-2">
        <Button
          ref="listButton"
          size="sm"
          variant="outline"
          :aria-expanded="listOpen"
          @click="listOpen = !listOpen"
        >
          Aufbewahrte Diktate{{ total === null ? '' : ` (${total})` }}
        </Button>
        <template v-if="listOpen && total">
          <Button
            v-if="evalCases > 0"
            size="sm"
            variant="ghost"
            :loading="exporting"
            @click="download"
          >
            {{ evalCases }} {{ evalCases === 1 ? 'Messfall' : 'Messfälle' }} herunterladen
          </Button>
          <Button
            ref="deleteAllButton"
            size="sm"
            variant="ghost"
            class="text-destructive"
            @click="ask({ kind: 'DELETE_ALL' })"
          >
            Alle löschen
          </Button>
        </template>
      </div>
      <template v-if="listOpen">
        <p v-if="total === null" class="text-muted-foreground">
          {{ list.isError.value ? 'Die Liste lässt sich gerade nicht abrufen.' : 'Wird geladen …' }}
        </p>
        <p v-else-if="total === 0" class="text-muted-foreground">
          {{
            settings.data.value?.dictationSamplesEnabled === false
              ? 'Keine. Das Aufbewahren ist ausgeschaltet; hier erscheint nur, was du als «schlecht erkannt» meldest.'
              : 'Noch keine. Hier erscheint jedes Diktat, das du übernimmst oder verwirfst.'
          }}
        </p>
        <ul v-else class="divide-y rounded-md border">
          <DictationSampleItem v-for="item in items" :key="item.id" :item="item" />
        </ul>
        <p v-if="total !== null && list.isError.value" class="text-muted-foreground" role="alert">
          Das Nachladen hat nicht geklappt.
        </p>
        <Button
          v-if="list.hasNextPage.value"
          size="sm"
          variant="ghost"
          :loading="list.isFetchingNextPage.value"
          @click="list.fetchNextPage()"
        >
          Mehr anzeigen
        </Button>
      </template>
    </div>
  </div>
</template>
