<script setup lang="ts">
import type {
  CompletenessField,
  DictationEventDraft,
  EventDto,
  EventPrefill,
  RecurrenceInputDto,
  SeriesEditScope,
  TemplateDto,
} from '@planner/shared'
import {
  eventPrefillToForm,
  localDateOf,
  missingEventFields,
  settleNotNeeded,
} from '@planner/shared'
import { Package, Sparkles, X } from 'lucide-vue-next'
import { computed, ref, useId, watch } from 'vue'
import { ApiError } from '@/api/client'
import { useCreateEvent, useDeleteEvent, useShops, useUpdateEvent } from '@/api/queries'
import ChainingPanel from '@/components/automation/ChainingPanel.vue'
import CommentsPanel from '@/components/CommentsPanel.vue'
import CompletenessLine from '@/components/completeness/CompletenessLine.vue'
import RecurrenceEditor from '@/components/event/RecurrenceEditor.vue'
import SeriesScopeDialog from '@/components/event/SeriesScopeDialog.vue'
import SaveAsTemplate from '@/components/template/SaveAsTemplate.vue'
import TemplatePicker from '@/components/template/TemplatePicker.vue'
import FormField from '@/components/FormField.vue'
import PlaceCombo from '@/components/place/PlaceCombo.vue'
import ReminderPicker from '@/components/notifications/ReminderPicker.vue'
import TagPicker from '@/components/TagPicker.vue'
import { TAGS_ENABLED } from '@/lib/features'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { useCompletionNotices } from '@/composables/useCompletionNotices'
import {
  EVENT_STATUS_LABELS,
  inputsToIso,
  isoToDayInput,
  isoToTimeInput,
} from '@/composables/useFormat'
import { autofocusField, useModalFocus } from '@/composables/useModalFocus'
import { useViewportFit } from '@/composables/useViewportFit'
import { openShipment } from '@/composables/useProcurementDialogs'
import { addMinutesToTime, applyEventTemplate } from '@/composables/useTemplates'
import { eventDraftToForm, eventFormToDraft, eventNextDayHint } from '@/lib/dictation-forms'
import { placeByName } from '@/lib/places'

/**
 * Termine anlegen und ändern.
 *
 * Trennt die beiden Darstellungsformen sauber: ganztägig arbeitet mit
 * Kalenderdaten, zeitgebunden mit Uhrzeiten. Der Umschalter blendet jeweils
 * die andere Form aus, statt beide gleichzeitig zu zeigen.
 *
 * Wird der Dialog mit `prefill` und `pendingConfirmationId` geöffnet, ist er
 * der interaktive Teil der Automatisierung: „Aufgabe abgehakt → Termin
 * erfassen". Derselbe Dialog wie beim Kalenderklick — keine eigene
 * Abschluss-Maske.
 */
const props = defineProps<{
  event?: EventDto | null
  open: boolean
  /**
   * Vorbelegung — der angeklickte Tag im Kalender (`day`) oder ein
   * Termin-Vorschlag einer Regel. Dieselbe Form wie im Vertrag; die
   * Abbildung auf das Formular macht `eventPrefillToForm` aus `/shared`.
   */
  prefill?: EventPrefill | null
  /** Aus einem Vorschlag: Speichern schliesst ihn in derselben Anfrage ab. */
  pendingConfirmationId?: string | null
  /** Der Name der Regel, die den Termin vorgeschlagen hat. */
  suggestedBy?: string | null
  /**
   * Entwurfsmodus der Diktat-Prüfliste: Formular aus dem Entwurf (nicht über
   * `EventPrefill`, damit ein leeres Ende leer bleibt), «In Prüfliste
   * übernehmen» statt Speichern, keine API-Aufrufe. Ein leeres Ende bleibt
   * leer; Ende vor Beginn heisst Folgetag. Ausgeblendet ist, was der Entwurf
   * nicht trägt: Vorlagen, Wiederholung, Reisezeiten, Status, Abwesenheit,
   * Erinnerungen, Löschen (`docs/spec-diktat.md`, 5.7).
   */
  dictationDraft?: DictationEventDraft | null
  /**
   * Ungefragt geöffnet (Termin-Vorschlag): Der Fokus geht aufs Fenster
   * selbst, nicht in den Titel. Wer gerade irgendwo tippt, schreibt sonst im
   * Vorschlag weiter, und Enter legte den Termin an.
   */
  unasked?: boolean

  /**
   * Eingebettet in «Neu erfassen» (`docs/spec-erfassen.md`, 7.1): ohne
   * Hülle, Überschrift, Schliessen-X, eigene Fokusfalle und eigenes
   * Scrollen; das hat das Fenster bzw. die Seite.
   */
  embedded?: boolean
}>()
const emit = defineEmits<{
  close: []
  saved: [EventDto]
  /** Entwurfsmodus: der geänderte Entwurf zurück an die Karte. */
  adopt: [DictationEventDraft]
}>()

/** Fokus hinein beim Öffnen, Tab im Kreis, zurück beim Schliessen. */
const dialogRoot = ref<HTMLElement | null>(null)
useModalFocus(dialogRoot, {
  open: () => !props.embedded,
  initialFocus: (root) => (props.unasked ? null : autofocusField(root)),
})
const headingId = useId()
/** Auf dem Telefon bei offener Tastatur: die Hülle auf den sichtbaren Ausschnitt. */
const viewportFit = useViewportFit()
const fitted = computed(() => (props.embedded ? undefined : viewportFit.value))

function onBackdropClick(): void {
  if (!props.embedded) emit('close')
}

const createEvent = useCreateEvent()
const updateEvent = useUpdateEvent()
const deleteEvent = useDeleteEvent()
const { announceEventCompleted } = useCompletionNotices()

const form = ref({
  title: '',
  isAllDay: false,
  day: '',
  startTime: '09:00',
  endTime: '10:00',
  endDay: '',
  location: '',
  /**
   * Der Ort aus der Ortsliste (Entwurf Orte, 7.7); `null` = freier Ort bzw.
   * keiner. `location` trägt immer den angezeigten Text.
   */
  placeId: null as string | null,
  travelBeforeMinutes: '',
  travelAfterMinutes: '',
  status: 'PLANNED',
  blocksCapacity: false,
  /**
   * Zählt der Termin zur Auslastung? Fehlt der Wert (alte Daten), gilt er als
   * belegt. Im Formular als «Belegt keine Zeit» (= `!busy`) gezeigt.
   */
  busy: true,
  descriptionMd: '',
  tagIds: [] as string[],
  reminderOffsets: [] as number[],
})
const formError = ref('')
const fieldErrors = ref<Record<string, string>>({})
const confirmDelete = ref(false)
const isEdit = computed(() => Boolean(props.event))
/** Entwurfsmodus: nie zugleich mit einem bestehenden Termin. */
const draftMode = computed(() => Boolean(props.dictationDraft) && !props.event)

/**
 * Vervollständigen (Entwurf Orte, 7.7): «Fehlt noch: Ort» bzw. «Nicht nötig:
 * Ort ×» aus dem Stand des Formulars. Bei Serien gilt die Serie als laufend
 * (ihr Ende kennt der Dialog nicht); gespeichert wird mit dem Wirkungsbereich.
 */
const notNeeded = ref<CompletenessField[]>([])
const shownNotNeeded = computed(() =>
  settleNotNeeded(notNeeded.value, { PLACE: Boolean(form.value.location.trim()) }, 'EVENT'),
)
const shownMissing = computed<CompletenessField[]>(() => {
  const event = props.event
  if (!event || draftMode.value) return []
  return missingEventFields(
    {
      endsAt: event.endsAt,
      isAllDay: form.value.isAllDay,
      busy: form.value.blocksCapacity ? true : form.value.busy,
      isDeliveryWindow: Boolean(event.shipmentId),
      location: form.value.location,
      notNeeded: notNeeded.value,
      series: event.seriesId ? { endsAt: null } : null,
    },
    new Date(),
  )
})
/** «endet am Folgetag», wenn das Ende nicht nach dem Beginn liegt. */
const nextDayHint = computed(() => (draftMode.value ? eventNextDayHint(form.value) : null))

/** Die Wiederholung — `null` heisst: ein einzelner Termin. */
const recurrence = ref<RecurrenceInputDto | null>(null)

/**
 * Verschiebt man den Beginn, wandert das Ende mit — die Dauer bleibt.
 *
 * So verhält sich jeder Kalender, und ohne es läge nach dem Vorschlag einer
 * Vorlage („eine Stunde") das Ende vor dem neuen Beginn, sobald man die
 * Uhrzeit ändert.
 */
watch(
  () => [form.value, form.value.startTime] as const,
  ([current, next], [before, previous]) => {
    // Ein neu gesetztes Formular (Öffnen, Vorlage, Vorschlag) ist kein
    // Verschieben — dort stehen Beginn und Ende schon zueinander passend.
    if (current !== before || !previous || current.isAllDay) return
    const minutes = (time: string): number | null => {
      const match = /^(\d{2}):(\d{2})$/.exec(time)
      return match ? Number(match[1]) * 60 + Number(match[2]) : null
    }
    const alt = minutes(previous)
    const ende = minutes(form.value.endTime)
    if (alt === null || ende === null || minutes(next) === null || ende < alt) return
    form.value.endTime = addMinutesToTime(next, ende - alt)
  },
)

/**
 * Legt eine Vorbelegung über das frische Formular.
 *
 * Eine Länge ohne feste Zeit („ein Coiffeur-Termin dauert eine Stunde")
 * wird ab der Beginnzeit des Formulars gerechnet — wann, entscheidet, wer
 * den Termin anlegt.
 */
function applyPrefill(prefill: EventPrefill): void {
  const patch = eventPrefillToForm(prefill)
  const next = { ...form.value }
  if (patch.title !== undefined) next.title = patch.title
  if (patch.location !== undefined || patch.placeId !== undefined) {
    // Der Ort der Vorlage nach Id (sein heutiger Name); sonst der Text, und
    // steht der so in der Ortsliste, verknüpfen. Lädt die Liste noch, geht
    // die Id mit — einen Ort im Papierkorb lehnt dann der Server ab.
    const loaded = shops.data.value
    const byId = patch.placeId ? loaded?.find((shop) => shop.id === patch.placeId) : undefined
    if (byId) {
      next.placeId = byId.id
      next.location = byId.name
    } else if (patch.placeId && !loaded && patch.location !== undefined) {
      next.placeId = patch.placeId
      next.location = patch.location
    } else if (patch.location !== undefined) {
      next.location = patch.location
      next.placeId = placeByName(loaded ?? [], patch.location)?.id ?? null
    }
  }
  if (patch.descriptionMd !== undefined) next.descriptionMd = patch.descriptionMd
  if (patch.status !== undefined) next.status = patch.status
  if (patch.blocksCapacity !== undefined) next.blocksCapacity = patch.blocksCapacity
  if (patch.travelBeforeMinutes !== undefined) {
    next.travelBeforeMinutes = patch.travelBeforeMinutes ? String(patch.travelBeforeMinutes) : ''
  }
  if (patch.travelAfterMinutes !== undefined) {
    next.travelAfterMinutes = patch.travelAfterMinutes ? String(patch.travelAfterMinutes) : ''
  }
  if (patch.tagIds !== undefined) next.tagIds = [...patch.tagIds]
  if (patch.isAllDay !== undefined) next.isAllDay = patch.isAllDay
  if (patch.day !== undefined) next.day = patch.day
  if (patch.endDay !== undefined) next.endDay = patch.endDay
  if (patch.startTime !== undefined) next.startTime = patch.startTime
  if (patch.endTime !== undefined) next.endTime = patch.endTime
  else if (patch.durationMinutes !== undefined) {
    next.endTime = addMinutesToTime(next.startTime, patch.durationMinutes)
  }
  form.value = next
  // Ohne eigenes Feld, wie beim Anwenden einer Vorlage: geht beim Anlegen mit.
  if (patch.assigneeUserId !== undefined) {
    templateExtras.value = { ...templateExtras.value, assigneeUserId: patch.assigneeUserId }
  }
  // «Kein Ort» der Vorlage (Paket V1): geht beim Anlegen mit, wie von Hand.
  if (patch.notNeeded !== undefined) {
    templateExtras.value = { ...templateExtras.value, notNeeded: patch.notNeeded }
  }
}

/** Werte der gewählten Vorlage ohne eigenes Feld — sie gehen beim Anlegen mit. */
const templateExtras = ref<Record<string, unknown>>({})

const shops = useShops()

/**
 * Legt eine Vorlage über das Formular. Die Länge der Vorlage rechnet ab der
 * Beginnzeit, die gerade im Formular steht — Tag und Uhrzeit setzt, wer den
 * Termin anlegt.
 */
function applyTemplate(template: TemplateDto): void {
  const payload = template.items[0]?.payload ?? {}
  const applied = applyEventTemplate(form.value, payload)
  form.value = applied.form
  templateExtras.value = applied.extras
  // Der Ort der Vorlage, soweit es ihn (ausserhalb des Papierkorbs) noch gibt;
  // sonst bleibt ihr Text ein freier Ort. Solange die Ortsliste lädt, geht die
  // Id mit — einen Ort im Papierkorb lehnt dann der Server ab.
  if (typeof payload.placeId === 'string' && !shops.data.value) {
    form.value.placeId = payload.placeId
    return
  }
  const place =
    typeof payload.placeId === 'string'
      ? (shops.data.value ?? []).find((shop) => shop.id === payload.placeId)
      : undefined
  if (place) {
    form.value.placeId = place.id
    form.value.location = place.name
  } else if (typeof payload.location === 'string') {
    form.value.placeId = placeByName(shops.data.value ?? [], payload.location)?.id ?? null
  }
}

/**
 * Die Rückfrage nach dem Wirkungsbereich.
 *
 * Sie steht **vor** dem Speichern und nicht danach: wer erst speichert und
 * dann fragt, hat die Änderung schon gemacht.
 */
const scopeAsk = ref<'update' | 'delete' | null>(null)

const isSeries = computed(() => Boolean(props.event?.seriesId))

/** Was «Als Vorlage speichern» vom Termin übernimmt; von Beginn und Ende nur die Länge. */
function templateValues(): string {
  const now = form.value
  const start = Date.parse(`1970-01-01T${now.startTime}:00Z`)
  const end = Date.parse(`1970-01-01T${now.endTime}:00Z`)
  return JSON.stringify([
    now.title,
    now.descriptionMd,
    now.location,
    now.placeId,
    now.isAllDay || end - start,
    now.travelBeforeMinutes,
    now.travelAfterMinutes,
    now.status,
    now.blocksCapacity,
    now.tagIds,
    notNeeded.value,
  ])
}
const openedTemplateValues = ref('')
const unsavedForTemplate = computed(() => templateValues() !== openedTemplateValues.value)

// Nur `open`, die **Id** und die Vorbelegung — nicht das Terminobjekt. Sonst
// setzte jede Hintergrund-Aktualisierung der Liste das offene Formular
// zurueck, mitten in der Eingabe.
watch(
  () => [props.open, props.event?.id, props.prefill, draftMode.value] as const,
  ([open]) => {
    if (!open) return
    formError.value = ''
    fieldErrors.value = {}
    confirmDelete.value = false
    templateExtras.value = {}
    const draft = props.dictationDraft
    if (draftMode.value && draft) {
      // Der Entwurf selbst, nicht `EventPrefill`: dessen Abbildung setzte ein
      // fehlendes Ende still auf «Beginn + 60 Minuten» (Befund B-3).
      form.value = {
        travelBeforeMinutes: '',
        travelAfterMinutes: '',
        status: 'PLANNED',
        blocksCapacity: false,
        reminderOffsets: [],
        ...eventDraftToForm(draft),
      }
      recurrence.value = null
      scopeAsk.value = null
      return
    }
    const event = props.event
    // Der heutige Tag in der Anwendungszeitzone, nicht in UTC — kurz nach
    // Mitternacht wäre es sonst noch gestern.
    const today = localDateOf(new Date())

    form.value = {
      title: event?.title ?? '',
      isAllDay: event?.isAllDay ?? false,
      day: event?.isAllDay
        ? (event.startDate ?? today)
        : isoToDayInput(event?.startsAt ?? null) || today,
      startTime: isoToTimeInput(event?.startsAt ?? null) || '09:00',
      endTime: isoToTimeInput(event?.endsAt ?? null) || '10:00',
      endDay: event?.endDate ?? '',
      location: event?.location ?? '',
      placeId: event?.placeId ?? null,
      travelBeforeMinutes: event?.travelBeforeMinutes ? String(event.travelBeforeMinutes) : '',
      travelAfterMinutes: event?.travelAfterMinutes ? String(event.travelAfterMinutes) : '',
      status: event?.status ?? 'PLANNED',
      blocksCapacity: event?.blocksCapacity ?? false,
      busy: event?.busy ?? true,
      descriptionMd: event?.descriptionMd ?? '',
      tagIds: [...(event?.tagIds ?? [])],
      reminderOffsets: [...(event?.reminderOffsets ?? [])],
    }
    notNeeded.value = event ? [...event.notNeeded] : []
    if (!event && props.prefill) applyPrefill(props.prefill)

    // Bei einer bestehenden Serie kommen Regel und Ende aus der Antwort mit —
    // der Dialog muss dafür nichts nachladen.
    recurrence.value = event?.recurrence
      ? {
          rule: event.recurrence.rule ?? {
            freq: 'WEEKLY',
            interval: 1,
            byDay: [],
            byMonthDay: [],
            byMonth: [],
          },
          end: event.recurrence.end,
          timezone: event.recurrence.timezone,
        }
      : null
    scopeAsk.value = null
    openedTemplateValues.value = templateValues()
  },
  { immediate: true },
)

/** Löschen ist weich — der Termin bleibt 30 Tage im Papierkorb. */
async function remove(scope: SeriesEditScope = 'this'): Promise<void> {
  if (!props.event) return
  formError.value = ''
  try {
    await deleteEvent.mutateAsync({ id: props.event.id, scope })
    emit('close')
  } catch (error) {
    formError.value = error instanceof ApiError ? error.message : 'Das Löschen hat nicht geklappt.'
    confirmDelete.value = false
  }
}

/** Erst fragen, dann löschen — bei einer Serie. */
function askRemove(): void {
  if (isSeries.value) {
    scopeAsk.value = 'delete'
    return
  }
  void remove()
}

function onScope(scope: SeriesEditScope): void {
  const mode = scopeAsk.value
  scopeAsk.value = null
  if (mode === 'delete') void remove(scope)
  else void save(scope)
}

/**
 * Speichern heisst bei einer Serie: erst fragen, wen es betrifft.
 *
 * Ohne die Rückfrage müsste die Anwendung raten — und jede Antwort wäre in der
 * Hälfte der Fälle falsch.
 */
/**
 * Entwurfsmodus: der geänderte Entwurf geht an die Karte zurück, gespeichert
 * wird nichts. `fragment`, Marken, Hinweise und Duplikat bleiben; neu
 * bewertet wird in der Karte (`applyDraftEdit`).
 */
function adoptDraft(): void {
  const previous = props.dictationDraft
  if (!previous) return
  fieldErrors.value = {}
  const result = eventFormToDraft(form.value, previous)
  if (!result.ok) {
    fieldErrors.value = result.fieldErrors
    return
  }
  emit('adopt', result.draft)
  emit('close')
}

/**
 * Für das Fenster «Neu erfassen»: der getippte Titel geht beim Wechsel der
 * Art mit; während des Speicherns ist der Umschalter gesperrt.
 */
defineExpose({
  entryTitle: (): string => form.value.title,
  isSaving: (): boolean => createEvent.isPending.value,
})

function submit(): void {
  if (draftMode.value) {
    adoptDraft()
    return
  }
  if (isSeries.value) {
    scopeAsk.value = 'update'
    return
  }
  void save('this')
}

async function save(scope: SeriesEditScope): Promise<void> {
  formError.value = ''

  const body: Record<string, unknown> = {
    ...(props.event ? {} : templateExtras.value),
    title: form.value.title.trim(),
    descriptionMd: form.value.descriptionMd.trim() || null,
    location: form.value.location.trim() || null,
    // Mit Ort setzt der Server `location` auf dessen Namen; `null` = freier Ort.
    // Ein genau getippter Ortsname ohne Wahl verknüpft den Ort (wie Vorlagen).
    placeId: form.value.location.trim()
      ? (form.value.placeId ?? placeByName(shops.data.value ?? [], form.value.location)?.id ?? null)
      : null,
    status: form.value.status,
    blocksCapacity: form.value.blocksCapacity,
    // Eine Abwesenheit belegt den ganzen Tag ohnehin; der Schalter ist dann
    // ausgeblendet, und es geht der gewöhnliche Wert mit.
    busy: form.value.blocksCapacity ? true : form.value.busy,
    tagIds: form.value.tagIds,
    isAllDay: form.value.isAllDay,
    reminderOffsets: form.value.reminderOffsets,
  }
  // «Kein Ort» nur bei bestehenden Terminen; ein Ort löscht die Marke (Server).
  if (props.event) body.notNeeded = notNeeded.value

  if (form.value.isAllDay) {
    // Ganztägig: echte Kalenderdaten, keine Zeitstempel um Mitternacht.
    body.startDate = form.value.day
    body.endDate = form.value.endDay || form.value.day
    body.startsAt = null
    body.endsAt = null
  } else {
    body.startsAt = inputsToIso(form.value.day, form.value.startTime)
    body.endsAt = inputsToIso(form.value.day, form.value.endTime)
    body.startDate = null
    body.endDate = null
    // Der Reisezeit-Puffer ist nur bei zeitgebundenen Terminen sinnvoll.
    body.travelBeforeMinutes = Number(form.value.travelBeforeMinutes) || 0
    body.travelAfterMinutes = Number(form.value.travelAfterMinutes) || 0
  }

  // Aus einem Vorschlag: der Server schliesst ihn beim Anlegen mit ab.
  if (!props.event && props.pendingConfirmationId) {
    body.pendingConfirmationId = props.pendingConfirmationId
  }

  // Der Rhythmus wandert nur mit, wenn er auch wirken kann: beim Anlegen
  // immer, beim Ändern nur mit „alle". Sonst schickte der Dialog bei jedem
  // Speichern eine Regeländerung mit, die niemand verlangt hat.
  if (!props.event) {
    body.recurrence = props.pendingConfirmationId ? null : recurrence.value
  } else if (scope === 'all') {
    body.recurrence = recurrence.value
  }

  // Der Status vor dem Speichern: «Rückgängig» setzt ihn wieder.
  const previousStatus = props.event?.status ?? null
  try {
    const saved = props.event
      ? await updateEvent.mutateAsync({ id: props.event.id, body, scope })
      : await createEvent.mutateAsync(body)
    // Ein Lieferfenster auf «Durchgeführt»: die Sendung gilt als erhalten.
    if (previousStatus && saved.status === 'COMPLETED') {
      announceEventCompleted(saved, previousStatus)
    }
    emit('saved', saved)
    emit('close')
  } catch (error) {
    formError.value =
      error instanceof ApiError ? error.message : 'Der Termin konnte nicht gespeichert werden.'
  }
}
</script>

<template>
  <div
    v-if="open"
    ref="dialogRoot"
    :class="
      embedded
        ? undefined
        : 'fixed inset-0 z-50 flex items-end justify-center bg-black/40 focus:outline-none sm:items-center sm:p-4'
    "
    :style="fitted"
    :role="embedded ? undefined : 'dialog'"
    :aria-modal="embedded ? undefined : 'true'"
    :aria-labelledby="embedded ? undefined : headingId"
    :tabindex="embedded ? undefined : -1"
    @click.self="onBackdropClick"
  >
    <!-- Eingebettet ohne Karte: Rahmen, Höhe und Scrollen hat das Fenster bzw. die Seite. -->
    <div
      :class="
        embedded
          ? 'w-full'
          : 'max-h-dvh w-full max-w-xl overflow-y-auto rounded-t-xl border bg-card p-6 shadow-lg sm:rounded-xl max-sm:h-dvh max-sm:max-w-none max-sm:rounded-none max-sm:border-0 max-sm:p-4 max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))]'
      "
      :style="fitted ? { height: '100%', maxHeight: '100%' } : undefined"
    >
      <!-- Auf dem Telefon füllt der Dialog den Bildschirm: Schliessen oben, wo man es sucht. -->
      <button
        v-if="!embedded"
        type="button"
        class="float-right -mr-2 -mt-2 flex size-11 items-center justify-center rounded-md text-muted-foreground sm:hidden sm:size-9"
        aria-label="Schliessen"
        @click="emit('close')"
      >
        <X class="size-5" aria-hidden="true" />
      </button>
      <!-- Eingebettet: keine Überschrift, «Aus Vorlage …» rechts über dem Formular. -->
      <div
        class="mb-5 flex flex-wrap items-center gap-2"
        :class="embedded ? 'justify-end' : 'justify-between'"
      >
        <h2 v-if="!embedded" :id="headingId" class="text-lg font-semibold">
          {{
            draftMode ? 'Termin aus der Prüfliste' : isEdit ? 'Termin bearbeiten' : 'Neuer Termin'
          }}
        </h2>
        <p
          v-if="draftMode && dictationDraft?.fragment"
          class="w-full text-sm text-muted-foreground"
          data-testid="dictation-fragment"
        >
          ‹{{ dictationDraft.fragment }}›
        </p>
        <SaveAsTemplate
          v-if="event"
          entity-type="EVENT"
          :entity-id="event.id"
          :suggested-name="event.title"
          :unsaved="unsavedForTemplate"
        />
        <TemplatePicker v-else-if="!draftMode" entity-type="EVENT" @apply="applyTemplate" />
        <p
          v-if="suggestedBy"
          class="flex w-full items-center gap-1.5 text-sm text-muted-foreground"
          data-testid="suggested-by"
        >
          <Sparkles class="size-4 shrink-0" aria-hidden="true" />
          Vorgeschlagen durch die Regel »{{ suggestedBy }}«
        </p>
      </div>

      <form class="space-y-5" novalidate @submit.prevent="submit">
        <Alert v-if="formError" variant="destructive">{{ formError }}</Alert>

        <!-- Ein Lieferfenster: der Termin gehört zu einer Sendung. -->
        <div
          v-if="event?.shipmentId"
          class="space-y-1 rounded-lg border bg-muted/40 px-3 py-2 text-sm"
          data-testid="event-shipment"
        >
          <p class="flex flex-wrap items-center gap-x-2">
            <Package class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            Lieferfenster für eine Sendung
            <button
              type="button"
              class="underline underline-offset-2"
              @click="openShipment(event.shipmentId)"
            >
              Sendung öffnen
            </button>
          </p>
          <p class="text-xs text-muted-foreground">
            «Durchgeführt» markiert die Sendung als erhalten.
          </p>
        </div>

        <FormField id="eventTitle" label="Titel" :error="fieldErrors.title">
          <Input id="eventTitle" v-model="form.title" autofocus />
        </FormField>

        <label class="flex items-center gap-2 text-sm">
          <input v-model="form.isAllDay" type="checkbox" class="size-4" />
          Ganztägig
        </label>

        <!-- Auf dem Handy zwei Spalten: Datum über die ganze Breite, darunter
             Von und Bis nebeneinander (ganztägig: Von und Bis als Daten). Ab
             `sm` alles in einer Zeile (ganztägig zwei Spalten, keine leere dritte). -->
        <div
          class="grid grid-cols-2 gap-x-3 gap-y-4 sm:gap-x-4"
          :class="form.isAllDay ? '' : 'sm:grid-cols-3'"
        >
          <FormField
            id="day"
            :class="form.isAllDay ? '' : 'col-span-2 sm:col-span-1'"
            :label="form.isAllDay ? 'Von' : 'Datum'"
            :error="fieldErrors.day"
          >
            <Input id="day" v-model="form.day" type="date" />
          </FormField>

          <template v-if="form.isAllDay">
            <FormField id="endDay" label="Bis (einschliesslich)" :error="fieldErrors.endDay">
              <Input id="endDay" v-model="form.endDay" type="date" :placeholder="form.day" />
            </FormField>
          </template>
          <template v-else>
            <FormField id="startTime" label="Von" :error="fieldErrors.startTime">
              <Input id="startTime" v-model="form.startTime" type="time" />
            </FormField>
            <FormField
              id="endTime"
              label="Bis"
              :error="fieldErrors.endTime"
              :hint="nextDayHint ?? undefined"
            >
              <Input id="endTime" v-model="form.endTime" type="time" />
            </FormField>
          </template>
        </div>

        <!-- Ein Entwurf mit Uhrzeit, der an einem anderen Tag endet (nicht bloss
             am Folgetag): der Endtag steht dann eigens da. -->
        <FormField
          v-if="draftMode && !form.isAllDay && form.endDay"
          id="endDayTimed"
          label="Ende am"
          hint="leer = am selben Tag bzw. am Folgetag"
          :error="fieldErrors.endDay"
        >
          <Input id="endDayTimed" v-model="form.endDay" type="date" />
        </FormField>

        <!-- Die Wiederholung steht direkt unter dem Datum: sie ist eine
             Aussage über die Zeit und gehört neben sie, nicht ans Ende. -->
        <RecurrenceEditor
          v-if="!pendingConfirmationId && !draftMode"
          v-model="recurrence"
          :anchor-date="form.day"
          :anchor-time="form.startTime"
          :disabled="isSeries"
        />

        <FormField id="location" label="Ort" :error="fieldErrors.location">
          <!-- Liste und freier Text in einem Feld (Entwurf Orte, 7.7), auch für
               Karten aus dem Diktat (Paket D1). -->
          <PlaceCombo
            id="location"
            v-model:location="form.location"
            v-model:place-id="form.placeId"
            :place-deleted="event?.placeDeleted"
            placeholder="z.B. Coiffeur Meier, Bern oder bei Anna"
          />
        </FormField>

        <!-- Reisezeit blockiert im Kalender mit und zählt in die Auslastung. -->
        <div v-if="!form.isAllDay && !draftMode" class="grid gap-4 sm:grid-cols-2">
          <FormField id="travelBefore" label="Anfahrt (Minuten)">
            <Input id="travelBefore" v-model="form.travelBeforeMinutes" type="number" min="0" />
          </FormField>
          <FormField id="travelAfter" label="Rückfahrt (Minuten)">
            <Input id="travelAfter" v-model="form.travelAfterMinutes" type="number" min="0" />
          </FormField>
        </div>

        <div v-if="!draftMode" class="grid gap-4 sm:grid-cols-2">
          <FormField id="eventStatus" label="Status">
            <select
              id="eventStatus"
              v-model="form.status"
              class="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option v-for="(label, value) in EVENT_STATUS_LABELS" :key="value" :value="value">
                {{ label }}
              </option>
            </select>
          </FormField>
        </div>

        <!-- Etwa ein Lieferfenster: man ist da, aber frei für anderes. Bei einer
             Abwesenheit sinnlos — sie setzt die Kapazität ohnehin auf null. -->
        <label v-if="!form.blocksCapacity" class="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            class="mt-0.5 size-4"
            :checked="!form.busy"
            data-testid="event-not-busy"
            @change="form.busy = !($event.target as HTMLInputElement).checked"
          />
          <span>
            Belegt keine Zeit
            <span class="block text-xs text-muted-foreground">
              Steht im Kalender, zählt aber nicht zur Auslastung des Tages.
            </span>
          </span>
        </label>

        <label v-if="form.isAllDay && !draftMode" class="flex items-start gap-2 text-sm">
          <input v-model="form.blocksCapacity" type="checkbox" class="mt-0.5 size-4" />
          <span>
            Abwesenheit
            <span class="block text-xs text-muted-foreground">
              Setzt die Tageskapazität auf null — für Ferien und Krankheit.
            </span>
          </span>
        </label>

        <!-- Erinnerungen erscheinen im Benachrichtigungszentrum. Bei einer
             Serie gelten sie für jede Instanz. -->
        <FormField v-if="!draftMode" id="eventReminders" label="Erinnerungen">
          <ReminderPicker v-model="form.reminderOffsets" :kind="form.isAllDay ? 'DAY' : 'TIMED'" />
        </FormField>

        <FormField v-if="TAGS_ENABLED" id="eventTags" label="Tags">
          <TagPicker v-model="form.tagIds" :allow-create="!draftMode" />
        </FormField>

        <CompletenessLine
          v-if="isEdit && !draftMode"
          :missing="shownMissing"
          :not-needed="shownNotNeeded"
          @restore="notNeeded = notNeeded.filter((field) => field !== $event)"
        />

        <FormField id="eventDescription" label="Beschreibung" :error="fieldErrors.descriptionMd">
          <textarea
            id="eventDescription"
            v-model="form.descriptionMd"
            rows="3"
            class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            placeholder="Markdown wird unterstützt."
          />
        </FormField>

        <div class="flex flex-wrap items-center justify-end gap-2 pt-1">
          <template v-if="isEdit">
            <Button
              v-if="!confirmDelete"
              type="button"
              variant="ghost"
              class="mr-auto text-destructive"
              @click="confirmDelete = true"
            >
              Löschen
            </Button>
            <div v-else class="mr-auto flex items-center gap-2">
              <span class="text-sm text-muted-foreground">In den Papierkorb?</span>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                :loading="deleteEvent.isPending.value"
                @click="askRemove"
              >
                Ja
              </Button>
              <Button type="button" variant="ghost" size="sm" @click="confirmDelete = false">
                Nein
              </Button>
            </div>
          </template>

          <Button type="button" variant="ghost" @click="emit('close')">Abbrechen</Button>
          <Button
            type="submit"
            :loading="!draftMode && (createEvent.isPending.value || updateEvent.isPending.value)"
          >
            {{ draftMode ? 'In Prüfliste übernehmen' : isEdit ? 'Speichern' : 'Anlegen' }}
          </Button>
        </div>
      </form>

      <!-- Kommentare wirken sofort, nicht erst beim Speichern. Sie hängen an
           einer Zeile, und die gibt es erst, wenn die Instanz von ihrer Serie
           abweicht — vorher steht dort der Hinweis statt eines Feldes, das
           beim Absenden ins Leere liefe. -->
      <div v-if="event?.entityId" class="mt-6 space-y-6 border-t pt-5">
        <ChainingPanel
          entity-type="EVENT"
          :entity-id="event.entityId"
          :entity-title="event.title"
          :series-instance="event.seriesId !== null"
        />
        <CommentsPanel entity-type="events" :entity-id="event.entityId" />
      </div>
      <p v-else-if="event?.seriesId" class="mt-6 border-t pt-5 text-xs text-muted-foreground">
        Kommentare und Verkettungen entstehen, sobald dieser Termin von der Serie abweicht.
      </p>
    </div>

    <SeriesScopeDialog
      :open="scopeAsk !== null"
      :mode="scopeAsk ?? 'update'"
      :title="event?.title ?? form.title"
      @choose="onScope"
      @cancel="scopeAsk = null"
    />
  </div>
</template>
