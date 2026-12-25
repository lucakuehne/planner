<script setup lang="ts">
import {
  missingTaskFields,
  settleNotNeeded,
  type AfterCompletionInputDto,
  type CompletenessField,
  type DictationTaskDraft,
  type TaskDto,
  type TemplateDto,
} from '@planner/shared'
import { ChevronLeft, Package, ShoppingBasket, Store, X } from 'lucide-vue-next'
import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue'
import { RouterLink } from 'vue-router'
import {
  useCreateTask,
  useDeleteTask,
  useShipments,
  useShops,
  useStatusSet,
  useTask,
  useUpdateTask,
} from '@/api/queries'
import { ApiError } from '@/api/client'
import ChainingPanel from '@/components/automation/ChainingPanel.vue'
import CommentsPanel from '@/components/CommentsPanel.vue'
import CompletenessLine from '@/components/completeness/CompletenessLine.vue'
import DictationStepLines from '@/components/dictation/DictationStepLines.vue'
import FormField from '@/components/FormField.vue'
import PlacePicker from '@/components/place/PlacePicker.vue'
import TagPicker from '@/components/TagPicker.vue'
import { TAGS_ENABLED } from '@/lib/features'
import ReminderPicker from '@/components/notifications/ReminderPicker.vue'
import AfterCompletionEditor from '@/components/task/AfterCompletionEditor.vue'
import DependencyPanel from '@/components/task/DependencyPanel.vue'
import SubtaskPanel from '@/components/task/SubtaskPanel.vue'
import SaveAsTemplate from '@/components/template/SaveAsTemplate.vue'
import TemplatePicker from '@/components/template/TemplatePicker.vue'
import TemplateStepList from '@/components/template/TemplateStepList.vue'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { timeSummary as summarise } from '@/composables/useCompletion'
import { completionFactsOf, useCompletionNotices } from '@/composables/useCompletionNotices'
import { applyTaskTemplate } from '@/composables/useTemplates'
import { deadlineToIso, isoToDayInput } from '@/composables/useFormat'
import { useModalFocus } from '@/composables/useModalFocus'
import { showNotice } from '@/composables/useNotices'
import { useTimedQuestion } from '@/composables/useTimedQuestion'
import { useViewportFit } from '@/composables/useViewportFit'
import { openShipment } from '@/composables/useProcurementDialogs'
import { draftOtherPlaces, taskDraftToForm, taskFormToDraft } from '@/lib/dictation-forms'
import { rememberPlaces } from '@/lib/places'
import { overrideQuestion, startedEarlyText, type OverrideQuestion } from '@/lib/steps'
import { repeatNote, templateStepCount } from '@/lib/template-steps'
import {
  followServer,
  hasUnsavedTemplateFields,
  sameValue,
  taskFormState,
  unchangedBodyKeys,
  type TaskFormState,
} from '@/lib/task-form'

/**
 * Aufgaben anlegen und ändern.
 *
 * Zeigt alle **vier** Datumsfelder — das ist der Grund, warum es die
 * Anwendung gibt. „Spätestens beginnen" bekommt einen Vorschlag aus Deadline
 * und Dauer, bleibt aber eigenständig: es bildet externe Fristen ab.
 */
const props = defineProps<{
  task?: TaskDto | null
  /**
   * Der Tag, nach dem die aufrufende Ansicht gerade filtert. Eine neue Aufgabe
   * bekommt ihn mit — sonst verschwände sie nach dem Anlegen aus genau der
   * Ansicht, in der man sie eben erfasst hat.
   */
  defaultTagId?: string | null
  /**
   * Vorgabe für den Titel einer neuen Aufgabe (mitgenommener Titel in «Neu
   * erfassen»): angelegt wird erst beim Speichern.
   */
  defaultTitle?: string | null
  open: boolean
  /**
   * Entwurfsmodus der Diktat-Prüfliste: Formular aus dem Entwurf, «In
   * Prüfliste übernehmen» statt Speichern, keine API-Aufrufe. Ausgeblendet
   * ist, was der Entwurf nicht trägt: Vorlagen, Status, «Spätestens
   * beginnen», Erinnerung, Wiederholung, Orte, Löschen
   * (`docs/spec-diktat.md`, 5.7).
   */
  dictationDraft?: DictationTaskDraft | null

  /**
   * Eingebettet in «Neu erfassen» (`docs/spec-erfassen.md`, 7.1): ohne
   * Hülle, Überschrift, Schliessen-X, eigene Fokusfalle und eigenes
   * Scrollen; das hat das Fenster bzw. die Seite.
   */
  embedded?: boolean

  /**
   * Als Schritt aus dem Dialog seiner Elternaufgabe geöffnet: deren Titel.
   * Statt des Schliessen-X steht dann oben «Zurück zu ‹…›».
   */
  backLabel?: string
}>()
const emit = defineEmits<{
  close: []
  saved: [TaskDto]
  /** Entwurfsmodus: der geänderte Entwurf zurück an die Karte. */
  adopt: [DictationTaskDraft]
}>()

/** Fokus hinein beim Öffnen, Tab im Kreis, zurück beim Schliessen (nicht eingebettet). */
const dialogRoot = ref<HTMLElement | null>(null)
useModalFocus(dialogRoot, { open: () => !props.embedded })
const headingId = useId()
/** Eltern- und Schrittdialog stehen zugleich im Dokument: eigene Kennungen für den Schritt. */
const fieldId = (name: string): string => (props.backLabel === undefined ? name : `step-${name}`)
/** Auf dem Telefon bei offener Tastatur: die Hülle auf den sichtbaren Ausschnitt. */
const viewportFit = useViewportFit()
const fitted = computed(() => (props.embedded ? undefined : viewportFit.value))

function onBackdropClick(): void {
  if (!props.embedded) emit('close')
}

const createTask = useCreateTask()
const updateTask = useUpdateTask()
const deleteTask = useDeleteTask()
const { announceCompletion } = useCompletionNotices()

/**
 * Der frische Stand der Aufgabe. Mehrere Ansichten übergeben nur eine
 * Momentaufnahme; Schritte und Abhängigkeiten wirken aber sofort und können
 * die Aufgabe sogar abschliessen, während der Dialog offen ist.
 */
const detail = useTask(() => (props.open ? (props.task?.id ?? null) : null))
const live = computed<TaskDto | null>(() => detail.data.value ?? props.task ?? null)

/** Der Schritt, der gerade über dieser Aufgabe offen ist. */
const openStep = ref<TaskDto | null>(null)

const form = ref({
  title: '',
  descriptionMd: '',
  statusId: '',
  earliestStartAt: '',
  latestStartAt: '',
  latestEndAt: '',
  estimatedDurationMinutes: '' as string,
  tagIds: [] as string[],
  /** Höchstens ein Wert: eine Erinnerung vor der Deadline. */
  reminderOffsets: [] as number[],
  /** Die möglichen Orte (Entwurf Orte, 7.1); ein Gang hat stattdessen seinen Gang-Ort. */
  placeIds: [] as string[],
})
/** Hat die Person den Status hier gewählt? Sonst folgt das Feld dem Server. */
const statusTouched = ref(false)
const formError = ref('')
/** Rückfrage beim Speichern: Ein Vorgänger ist offen oder die Wartezeit läuft noch. */
const question = useTimedQuestion<OverrideQuestion>()
const questionBox = ref<HTMLElement | null>(null)
const fieldErrors = ref<Record<string, string>>({})
const confirmDelete = ref(false)

/** „X nach Erledigung" — `null` heisst: einmalige Aufgabe. */
const afterCompletion = ref<AfterCompletionInputDto | null>(null)

/**
 * «Kein Gang mehr» (Entwurf Orte, 5.2): der Gang-Ort wird ein möglicher Ort,
 * die Aufgabe ist kein Einkaufsgang mehr (Pakete hängen sich nicht mehr an).
 * Erst beim Speichern. Den Gang-Ort setzt sonst nur das System; der Dialog
 * schickt `shopId` nie von sich aus — ein Gang zu einem Ort im Papierkorb
 * (im DTO `null`) bliebe so verbunden, und Wiederherstellen verbände ihn.
 */
const tripEnded = ref(false)
/** Ein Gang (mit Ort ausserhalb des Papierkorbs), solange er nicht gelöst wird. */
const isTrip = computed(() => Boolean(props.task?.shopId) && !tripEnded.value)

/**
 * Ein Abhol-Gang (Sendungen hängen daran, die Deadline folgt ihrer Frist)
 * lässt sich nicht lösen: Die Sendungen blieben an einer Aufgabe hängen, die
 * kein Gang mehr ist, und das nächste bereite Paket legte einen zweiten Gang an.
 */
const canEndTrip = computed(
  () =>
    Boolean(props.task) && !props.task?.deadlineLocked && (props.task?.shipmentCount ?? 0) === 0,
)

function endTrip(): void {
  const shopId = props.task?.shopId
  if (!shopId || !canEndTrip.value) return
  tripEnded.value = true
  if (!form.value.placeIds.includes(shopId)) form.value.placeIds = [...form.value.placeIds, shopId]
}

/**
 * «Rhythmus beenden» bei einem eingeplanten Wocheneinkauf (`planSlot`).
 *
 * Dessen Wiederholung lässt sich im Dialog nicht umbauen — Wochentage und
 * Uhrzeit legt «Einkauf einplanen» fest, der `AfterCompletionEditor` kennt
 * sie nicht. Er könnte nur einen Abstand schicken und so die Einrastung
 * verfälschen. Deshalb gibt es hier nur: beenden, beim Speichern.
 */
const rhythmEnded = ref(false)

/**
 * Die Sendungen an diesem Gang — für «Sendung öffnen» und die Paketzeile.
 * Nur geladen, wenn es überhaupt welche gibt.
 */
const shipmentsWanted = computed(() =>
  Boolean(props.open && props.task && (props.task.deadlineLocked || props.task.shipmentCount > 0)),
)
const shipments = useShipments(() => ({ taskId: props.task?.id ?? '' }), shipmentsWanted)
const taskShipments = computed(() =>
  shipmentsWanted.value ? (shipments.data.value?.items ?? []) : [],
)

/** Die Deadline folgt der Frist einer Sendung und ist hier nicht änderbar. */
const deadlineLocked = computed(() => Boolean(props.task?.deadlineLocked))

/**
 * Vervollständigen (Entwurf Orte, 7.1): «Fehlt noch» und «Nicht nötig», nur
 * bei bestehenden Aufgaben, aus dem Stand des Formulars gerechnet. Das × bei
 * «Nicht nötig» nimmt das Ignorieren zurück (beim Speichern).
 */
const notNeeded = ref<CompletenessField[]>([])
/**
 * Ein Gang zu einem Ort im Papierkorb: Das DTO zeigt den Ort nicht
 * (`shopId` leer), der Server zählt ihn aber als vorhanden (E12). Erkennbar
 * daran, dass der Server keinen Ort vermisst, obwohl weder Orte noch eine
 * Marke da sind.
 */
const hiddenTripPlace = computed(() => {
  const task = props.task
  return Boolean(
    task &&
    !task.shopId &&
    task.places.length === 0 &&
    !task.missing.includes('PLACE') &&
    !task.notNeeded.includes('PLACE'),
  )
})
const completenessValues = computed(() => ({
  DURATION: Boolean(form.value.estimatedDurationMinutes.trim()),
  DEADLINE: afterCompletion.value
    ? afterCompletion.value.dueOffsetDays !== null
    : Boolean(form.value.latestEndAt),
  PLACE: isTrip.value || form.value.placeIds.length > 0 || hiddenTripPlace.value,
}))
const shownNotNeeded = computed(() => settleNotNeeded(notNeeded.value, completenessValues.value))
const shownMissing = computed<CompletenessField[]>(() => {
  const task = props.task
  if (!task || draftMode.value) return []
  const values = completenessValues.value
  return missingTaskFields({
    statusCategory: live.value?.statusCategory ?? task.statusCategory,
    parentTaskId: task.parentTaskId,
    estimatedDurationMinutes: values.DURATION ? 1 : null,
    latestEndAt: values.DEADLINE ? 'gesetzt' : null,
    series: afterCompletion.value ? { dueOffsetDays: values.DEADLINE ? 1 : null } : null,
    deadlineLocked: deadlineLocked.value,
    hasPlace: values.PLACE,
    notNeeded: notNeeded.value,
  })
})
function restoreField(field: CompletenessField): void {
  notNeeded.value = notNeeded.value.filter((entry) => entry !== field)
}

function showShipment(id: string): void {
  openShipment(id)
}

/**
 * Werte der zuletzt gewählten Vorlage, für die der Dialog kein Feld hat.
 * Sie gehen beim Anlegen mit — was die Vorlage sagt, soll das Objekt tragen.
 */
const templateExtras = ref<Record<string, unknown>>({})
/** Die gewählte Vorlage. Ihre Schritte legt der Server beim Anlegen mit an. */
const chosenTemplate = ref<TemplateDto | null>(null)

/** Hebt die Wahl auf. Was schon im Formular steht, bleibt: Es sind jetzt Eingaben. */
function clearTemplate(): void {
  chosenTemplate.value = null
  templateExtras.value = {}
}

/** «Vorlage entfernen»: Der Knopf verschwindet mit der Liste, der Fokus geht zur Auswahl. */
async function removeTemplate(): Promise<void> {
  clearTemplate()
  await nextTick()
  if (document.activeElement === document.body) {
    templatePicker.value?.focus()
  }
}
const templatePicker = ref<InstanceType<typeof TemplatePicker> | null>(null)

const shops = useShops()

function applyTemplate(template: TemplateDto): void {
  const payload = template.items[0]?.payload ?? {}
  const applied = applyTaskTemplate(form.value, payload)
  form.value = applied.form
  templateExtras.value = applied.extras
  // Die Orte der Vorlage, soweit es sie (ausserhalb des Papierkorbs) noch gibt.
  // Solange die Ortsliste lädt, gehen alle mit; einen Ort im Papierkorb lehnt
  // dann der Server ab, statt dass die Orte still verloren gehen.
  if (Array.isArray(payload.placeIds)) {
    const loaded = shops.data.value
    const alive = loaded ? new Set(loaded.map((shop) => shop.id)) : undefined
    form.value.placeIds = (payload.placeIds as unknown[]).filter(
      (id): id is string => typeof id === 'string' && (!alive || alive.has(id)),
    )
  }
}

/** Woher die Schritte bei der Wiederholung kommen, oder dass sie fehlen werden. */
const repeatHint = computed(() =>
  repeatNote(
    live.value,
    props.task?.planSlot ? !rhythmEnded.value : afterCompletion.value !== null,
  ),
)
const saveAsTemplate = ref<InstanceType<typeof SaveAsTemplate> | null>(null)

const statusSet = useStatusSet()
/** Entwurfsmodus: nie zugleich mit einer bestehenden Aufgabe. */
const draftMode = computed(() => Boolean(props.dictationDraft) && !props.task)
/** Neue und mehrdeutige Orte des Entwurfs: sie bleiben, bearbeitet werden sie in der Karte. */
const draftPlacesElsewhere = computed(() =>
  props.dictationDraft ? draftOtherPlaces(props.dictationDraft) : [],
)
const isEdit = computed(() => Boolean(props.task))
const heading = computed(() => {
  if (draftMode.value) return 'Aufgabe aus der Prüfliste'
  if (!props.task) return 'Neue Aufgabe'
  return props.task.parentTaskId ? 'Schritt bearbeiten' : 'Aufgabe bearbeiten'
})

/**
 * Was die Aufgabe gekostet hat — nur Anzeige, nicht änderbar.
 *
 * Die Ist-Dauer entsteht beim Abhaken und bleibt dort stehen. Ein Feld, in
 * dem sie sich jederzeit überschreiben liesse, wäre keine Messung mehr,
 * sondern eine zweite Schätzung — und genau die gibt es schon. Wer sich
 * vertippt hat, öffnet die Aufgabe wieder und hakt sie erneut ab; dann steht
 * der alte Wert im Feld.
 */
const timeSummary = computed(() => (props.task ? summarise(props.task) : null))

/** Vorschlag aus Deadline minus Dauer — nur Anzeige, nie gespeichert. */
const suggestedStart = computed(() => {
  const minutes = Number(form.value.estimatedDurationMinutes)
  if (!form.value.latestEndAt || !minutes) return ''
  const end = new Date(`${form.value.latestEndAt}T23:59:59`)
  return isoToDayInput(new Date(end.getTime() - minutes * 60_000).toISOString())
})

/**
 * Der gespeicherte Stand, von dem das Formular ausgeht. Was ihm noch
 * entspricht, hat hier niemand geändert: Es folgt dem Server und geht beim
 * Speichern nicht mit.
 */
const base = shallowRef<{ state: TaskFormState; updatedAt: string } | null>(null)

// Bewusst nur `open` und die **Id**, nicht das Aufgabenobjekt: Schritte
// und Kommentare wirken sofort und entwerten die Abfrage, die Aufgabe kommt
// also als neues Objekt zurueck. Auf das Objekt zu horchen hiesse, das
// Formular mitten im Tippen auf den gespeicherten Stand zurueckzusetzen.
watch(
  () => [props.open, props.task?.id, draftMode.value] as const,
  ([open]) => {
    openStep.value = null
    statusTouched.value = false
    base.value = null
    question.value = null
    if (!open) return
    formError.value = ''
    fieldErrors.value = {}
    confirmDelete.value = false
    clearTemplate()
    const draft = props.dictationDraft
    if (draftMode.value && draft) {
      // Nur die Felder, die der Entwurf trägt; der Rest bleibt leer und
      // ausgeblendet.
      form.value = {
        statusId: '',
        latestStartAt: '',
        reminderOffsets: [],
        ...taskDraftToForm(draft),
      }
      tripEnded.value = false
      rhythmEnded.value = false
      afterCompletion.value = null
      return
    }
    const task = props.task
    const state = taskFormState(task ?? null)
    if (task) base.value = { state, updatedAt: task.updatedAt }
    else {
      state.title = props.defaultTitle ?? ''
      state.tagIds = props.defaultTagId ? [props.defaultTagId] : []
    }
    tripEnded.value = false
    rhythmEnded.value = false
    fillForm(state)
  },
  { immediate: true },
)

function fillForm(state: TaskFormState): void {
  // Eine Kopie, damit nichts im Formular `base` verändert. Über JSON, weil
  // `structuredClone` an reaktiven Werten scheitert.
  const copy = JSON.parse(JSON.stringify(state)) as TaskFormState
  const { notNeeded: marks, afterCompletion: repeat, ...fields } = copy
  form.value = fields
  notNeeded.value = marks
  afterCompletion.value = repeat
}

/** Der jetzige Stand des Formulars, vergleichbar mit `base`. */
function currentState(): TaskFormState {
  return { ...form.value, notNeeded: notNeeded.value, afterCompletion: afterCompletion.value }
}

/** Für «Als Vorlage speichern»: Der Server nimmt den gespeicherten Stand. */
const unsavedForTemplate = computed(
  () => base.value !== null && hasUnsavedTemplateFields(currentState(), base.value.state),
)

/*
 * Der frische Stand ist da: Unberührte Felder ziehen nach, Getipptes bleibt.
 * So zeigt der Dialog auch dann das Gespeicherte, wenn er mit einem älteren
 * Zwischenstand aufging, und den neuen Status, wenn sich die Aufgabe bei
 * offenem Dialog selbst abschliesst (letzter Schritt).
 */
watch(
  () => [detail.data.value, detail.isFetching.value, base.value] as const,
  ([fresh, fetching, before]) => {
    if (!fresh || fetching || !before || fresh.id !== props.task?.id) return
    if (fresh.updatedAt < before.updatedAt) return
    const state = taskFormState(fresh)
    if (sameValue(state, before.state)) return
    const current = currentState()
    const next = followServer(current, before.state, state)
    if (statusTouched.value) next.statusId = current.statusId
    fillForm(next)
    base.value = { state, updatedAt: fresh.updatedAt }
  },
  { immediate: true },
)

/**
 * Löschen ist weich: die Aufgabe landet im Papierkorb und bleibt 30 Tage
 * wiederherstellbar. Deshalb genügt hier eine Rückfrage statt einer Warnung.
 */
async function remove(): Promise<void> {
  if (!props.task) return
  formError.value = ''
  try {
    await deleteTask.mutateAsync(props.task.id)
    emit('close')
  } catch (error) {
    formError.value = error instanceof ApiError ? error.message : 'Das Löschen hat nicht geklappt.'
    confirmDelete.value = false
  }
}

/**
 * Entwurfsmodus: der geänderte Entwurf geht an die Karte zurück, gespeichert
 * wird nichts. `fragment`, Marken, Hinweise und Duplikat bleiben; neu
 * bewertet wird in der Karte (`applyDraftEdit`).
 */
function adoptDraft(): void {
  const previous = props.dictationDraft
  if (!previous) return
  const result = taskFormToDraft(form.value, previous)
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
  isSaving: (): boolean => createTask.isPending.value,
})

/** `override`: «Trotzdem speichern» nach der Rückfrage. */
async function submit(override = false): Promise<void> {
  formError.value = ''
  question.value = null
  fieldErrors.value = {}
  if (draftMode.value) {
    adoptDraft()
    return
  }

  const duration = form.value.estimatedDurationMinutes.trim()
  const body: Record<string, unknown> = {
    ...(props.task ? {} : templateExtras.value),
    // Nur mit Schritten: Alles andere steht schon im Formular, und das Anlegen
    // soll nicht an einer inzwischen gelöschten Vorlage scheitern.
    ...(!props.task && chosenTemplate.value && templateStepCount(chosenTemplate.value) > 0
      ? { templateId: chosenTemplate.value.id }
      : {}),
    title: form.value.title.trim(),
    descriptionMd: form.value.descriptionMd.trim() || null,
    earliestStartAt: deadlineToIso(form.value.earliestStartAt),
    latestStartAt: deadlineToIso(form.value.latestStartAt),
    latestEndAt: deadlineToIso(form.value.latestEndAt),
    estimatedDurationMinutes: duration ? Number(duration) : null,
    tagIds: form.value.tagIds,
    // Ohne Deadline gibt es kein „vorher" — dann auch keine Erinnerung.
    reminderOffsetMinutes: form.value.latestEndAt ? (form.value.reminderOffsets[0] ?? null) : null,
  }
  // Bei bestehenden Aufgaben nur, wenn hier gewählt: sonst öffnete «Speichern»
  // eine Aufgabe wieder, die sich inzwischen selbst abgeschlossen hat.
  if (form.value.statusId && (!props.task || statusTouched.value)) {
    body.statusId = form.value.statusId
  }
  // Ignoriert-Marken nur bei bestehenden Aufgaben; der Server löscht die für
  // Angaben mit Wert selbst (Löschregel).
  if (props.task) body.notNeeded = notNeeded.value
  if (tripEnded.value) {
    body.shopId = null
    body.placeIds = form.value.placeIds
  } else if (!isTrip.value) {
    body.placeIds = form.value.placeIds
  }
  // Eine gesperrte Deadline gehört der Sendung. Mitgeschickt würde sie zwar
  // als gleich erkannt, aber jede Abweichung (etwa ein Tag, den die Sendung
  // inzwischen verschoben hat) gäbe einen 409.
  if (deadlineLocked.value) delete body.latestEndAt
  if (props.task?.planSlot) {
    // Ein eingeplanter Einkauf: nur «beenden» geht mit, sonst bleibt der
    // Rhythmus unberührt (siehe `rhythmEnded`).
    if (rhythmEnded.value) body.afterCompletion = null
  } else {
    // Auch als `null`: so hebt das Abwählen die Wiederholung wirklich auf,
    // statt sie nur nicht zu erwähnen.
    body.afterCompletion = afterCompletion.value
  }

  // Nur Geändertes: Ein Feld, das hier niemand angefasst hat, überschriebe
  // sonst, was inzwischen anderswo gespeichert wurde.
  if (base.value) {
    for (const key of unchangedBodyKeys(currentState(), base.value.state)) {
      // «Rhythmus beenden» steht nicht im Formular, sondern in `rhythmEnded`.
      if (key !== 'afterCompletion' || !rhythmEnded.value) delete body[key]
    }
  }

  if (override) body.overrideDependencyLock = true

  const before = live.value
  try {
    const saved = props.task
      ? await updateTask.mutateAsync({ id: props.task.id, body })
      : await createTask.mutateAsync(body)
    if (body.placeIds) rememberPlaces(form.value.placeIds)
    // Auf «erledigt» gestellt wirkt wie Abhaken, auch für die Elternaufgabe.
    if (before && before.statusCategory !== 'DONE' && saved.statusCategory === 'DONE') {
      announceCompletion(completionFactsOf(before), saved)
    }
    const early = before && startedEarlyText(before, saved.statusCategory, new Date())
    if (early) showNotice('Noch nicht bereit', early)
    emit('saved', saved)
    emit('close')
  } catch (error) {
    question.value = overrideQuestion(error, new Date(), 'Trotzdem speichern')
    if (question.value) {
      // Sie steht bei den Knöpfen; bei offener Tastatur läge sie sonst darunter.
      await nextTick()
      questionBox.value?.scrollIntoView({ block: 'nearest' })
      // Der gesperrte Knopf verlor den Fokus: Tab soll bei der Rückfrage weitergehen.
      if (document.activeElement === document.body) {
        questionBox.value?.focus({ preventScroll: true })
      }
    } else if (error instanceof ApiError) {
      fieldErrors.value = error.fieldErrors
      formError.value = Object.keys(error.fieldErrors).length ? '' : error.message
    } else {
      formError.value = 'Die Aufgabe konnte nicht gespeichert werden.'
    }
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
        : 'fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 focus:outline-none sm:items-center sm:p-4'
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
          : 'max-h-dvh w-full max-w-2xl overflow-y-auto rounded-t-xl border bg-card p-6 shadow-lg sm:rounded-xl max-sm:h-dvh max-sm:max-w-none max-sm:rounded-none max-sm:border-0 max-sm:p-4 max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))]'
      "
      :style="fitted ? { height: '100%', maxHeight: '100%' } : undefined"
    >
      <!-- Schritt über seiner Aufgabe: zurück statt schliessen, auf jedem Gerät. -->
      <button
        v-if="backLabel !== undefined"
        type="button"
        class="-ml-2 -mt-2 mb-2 flex min-h-11 max-w-full items-center gap-1 rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        data-testid="step-back"
        @click="emit('close')"
      >
        <ChevronLeft class="size-4 shrink-0" aria-hidden="true" />
        <span class="truncate">Zurück zu «{{ backLabel }}»</span>
      </button>
      <!-- Auf dem Telefon füllt der Dialog den Bildschirm: Schliessen oben, wo man es sucht. -->
      <button
        v-else-if="!embedded"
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
          {{ heading }}
        </h2>
        <!-- Direkt geöffnet (Aktuell, Zu planen, Suche): wozu der Schritt gehört. -->
        <p
          v-if="live?.parent && backLabel === undefined"
          class="order-last w-full break-words text-sm text-muted-foreground"
          data-testid="step-parent"
        >
          Schritt von «{{ live.parent.title }}»
        </p>
        <p
          v-if="draftMode && dictationDraft?.fragment"
          class="w-full text-sm text-muted-foreground"
          data-testid="dictation-fragment"
        >
          ‹{{ dictationDraft.fragment }}›
        </p>
        <div
          v-if="draftMode && dictationDraft && dictationDraft.steps.length > 0"
          class="w-full space-y-1 text-sm text-muted-foreground"
        >
          <p>Schritte (in der Karte bearbeiten):</p>
          <DictationStepLines :draft="dictationDraft" />
        </div>
        <SaveAsTemplate
          v-if="task"
          ref="saveAsTemplate"
          entity-type="TASK"
          :entity-id="task.id"
          :suggested-name="live?.template?.name ?? task.title"
          :task="live"
          :unsaved="unsavedForTemplate"
        />
        <TemplatePicker
          v-else-if="!draftMode"
          ref="templatePicker"
          v-model:template="chosenTemplate"
          entity-type="TASK"
          @apply="applyTemplate"
          @clear="clearTemplate"
        />
      </div>

      <form class="space-y-5" novalidate @submit.prevent="submit()">
        <Alert v-if="formError" variant="destructive">{{ formError }}</Alert>

        <FormField :id="fieldId('title')" label="Titel" :error="fieldErrors.title">
          <Input
            :id="fieldId('title')"
            v-model="form.title"
            autofocus
            :invalid="!!fieldErrors.title"
          />
        </FormField>

        <!-- Keine Priorität: die eigene Reihenfolge in der Liste sagt, was wichtiger ist. -->
        <div v-if="!draftMode" class="grid gap-4 sm:grid-cols-2">
          <!-- An ihrer Stelle die Orte (Entwurf Orte, 7.1). Ein Gang hat genau
               seinen Gang-Ort; mögliche Orte erst nach «Kein Gang mehr». -->
          <FormField
            v-if="isTrip && task"
            :id="fieldId('taskTrip')"
            label="Ort"
            class="sm:col-span-2"
            :hint="
              task.shopKind === 'ONLINE'
                ? 'Online-Orte besucht man nicht. Mit «Kein Gang mehr» bleibt er ein möglicher Ort.'
                : 'Pakete zum Abholen hängen sich an diesen Gang.'
            "
          >
            <div class="flex flex-wrap items-center gap-2" data-testid="task-trip">
              <span class="inline-flex items-center gap-1.5 text-sm">
                <Store class="size-4 text-muted-foreground" aria-hidden="true" />
                Gang zu {{ task.shopName }}
              </span>
              <RouterLink
                :to="
                  task.shopKind === 'ONLINE'
                    ? { name: 'besorgen' }
                    : { name: 'besorgen-laden', params: { shopId: task.shopId } }
                "
                class="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm hover:bg-accent max-md:h-11"
                @click="emit('close')"
              >
                <ShoppingBasket class="size-4" aria-hidden="true" />
                Einkaufsliste öffnen
              </RouterLink>
              <Button
                v-if="canEndTrip"
                :id="fieldId('taskTrip-end')"
                type="button"
                variant="ghost"
                size="sm"
                @click="endTrip"
              >
                Kein Gang mehr
              </Button>
            </div>
          </FormField>
          <FormField
            v-else
            :id="fieldId('taskPlaces')"
            label="Orte"
            class="sm:col-span-2"
            :error="fieldErrors.placeIds"
            :hint="
              tripEnded
                ? 'Kein Gang mehr — beim Speichern. Ein Ort macht keinen Termin.'
                : 'Wo sich das erledigen lässt; mehrere möglich. Ein Ort macht keinen Termin.'
            "
          >
            <PlacePicker
              :id="fieldId('taskPlaces')"
              v-model="form.placeIds"
              :known="task?.places ?? []"
            />
          </FormField>
          <FormField :id="fieldId('status')" label="Status">
            <select
              :id="fieldId('status')"
              v-model="form.statusId"
              class="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              @change="statusTouched = true"
            >
              <!-- Leer lässt den Server wählen: den ersten offenen Status des Sets. -->
              <option value="">Erster offener Status</option>
              <option
                v-for="status in statusSet.data.value?.statuses ?? []"
                :key="status.id"
                :value="status.id"
              >
                {{ status.name }}
              </option>
            </select>
          </FormField>
        </div>

        <!-- «Details …» aus dem Diktat: bekannte Orte wählbar, neue und
             mehrdeutige bleiben stehen (sie bearbeitet die Karte, Paket D1). -->
        <FormField
          v-else
          :id="fieldId('taskDraftPlaces')"
          label="Orte"
          hint="Wo sich das erledigen lässt; mehrere möglich. Ein Ort macht keinen Termin."
        >
          <PlacePicker :id="fieldId('taskDraftPlaces')" v-model="form.placeIds" />
          <p
            v-if="draftPlacesElsewhere.length > 0"
            class="mt-1 text-xs text-muted-foreground"
            data-testid="task-draft-other-places"
          >
            In der Karte:
            {{
              draftPlacesElsewhere
                .map((place) =>
                  place.ambiguous ? `${place.label} (Ort wählen)` : `${place.label} (neu)`,
                )
                .join(', ')
            }}
          </p>
        </FormField>

        <TemplateStepList
          v-if="!task && chosenTemplate && templateStepCount(chosenTemplate) > 0"
          :template="chosenTemplate"
          :heading="`Schritte aus «${chosenTemplate.name}»`"
        >
          <p class="text-xs text-muted-foreground">
            Ändern kannst du sie nach dem Speichern an der Aufgabe.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            class="pointer-coarse:h-11"
            @click="removeTemplate"
          >
            Vorlage entfernen
          </Button>
        </TemplateStepList>

        <!--
          Die vier Datumsfelder. ClickUp kennt nur zwei davon — hier steht die
          Planung vollständig: von wann bis wann, und wie lange es dauert.
        -->
        <fieldset class="space-y-4 rounded-lg border p-4">
          <legend class="px-1 text-sm font-medium">Zeitliche Randbedingungen</legend>

          <div class="grid gap-4 sm:grid-cols-2">
            <FormField
              :id="fieldId('earliestStart')"
              label="Frühestens beginnen"
              :error="fieldErrors.earliestStartAt"
            >
              <Input :id="fieldId('earliestStart')" v-model="form.earliestStartAt" type="date" />
            </FormField>

            <FormField
              :id="fieldId('latestEnd')"
              label="Spätestens abschliessen"
              :error="fieldErrors.latestEndAt"
            >
              <Input
                :id="fieldId('latestEnd')"
                v-model="form.latestEndAt"
                type="date"
                :disabled="deadlineLocked"
              />
              <!-- Die Frist der Sendung bestimmt die Deadline; ändern lässt sie
                   sich nur dort. -->
              <p
                v-if="deadlineLocked"
                class="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground"
                data-testid="deadline-lock"
              >
                {{ task?.deadlineLockLabel ?? 'aus der Sendung' }}
                <button
                  v-if="taskShipments[0]"
                  type="button"
                  class="text-foreground underline underline-offset-2"
                  @click="showShipment(taskShipments[0].id)"
                >
                  Sendung öffnen
                </button>
              </p>
            </FormField>
          </div>

          <!-- Erinnert im Benachrichtigungszentrum, solange die Aufgabe offen ist. -->
          <FormField
            v-if="form.latestEndAt && !draftMode"
            :id="fieldId('taskReminder')"
            label="Erinnerung vor der Deadline"
          >
            <ReminderPicker v-model="form.reminderOffsets" kind="DAY" single />
          </FormField>

          <div class="grid gap-4 sm:grid-cols-2">
            <FormField
              :id="fieldId('duration')"
              label="Voraussichtliche Dauer (Minuten)"
              :error="fieldErrors.estimatedDurationMinutes"
            >
              <Input
                :id="fieldId('duration')"
                v-model="form.estimatedDurationMinutes"
                type="number"
                min="1"
                placeholder="z.B. 90"
              />
            </FormField>

            <FormField
              v-if="!draftMode"
              :id="fieldId('latestStart')"
              label="Spätestens beginnen"
              :error="fieldErrors.latestStartAt"
              :hint="
                suggestedStart && !form.latestStartAt
                  ? `Vorschlag aus Deadline und Dauer: ${suggestedStart}`
                  : 'Für externe Fristen — unabhängig von der Dauer.'
              "
            >
              <div class="flex gap-2">
                <Input :id="fieldId('latestStart')" v-model="form.latestStartAt" type="date" />
                <Button
                  v-if="suggestedStart && !form.latestStartAt"
                  type="button"
                  variant="outline"
                  size="sm"
                  @click="form.latestStartAt = suggestedStart"
                >
                  Übernehmen
                </Button>
              </div>
            </FormField>
          </div>

          <!-- Die Zeitbilanz: geplant, gebraucht, und wie weit die Schätzung
               danebenlag. Sie steht nur da, wenn es etwas zu berichten gibt. -->
          <p v-if="timeSummary" class="text-xs text-muted-foreground">{{ timeSummary }}</p>

          <!-- Die Wiederholung gehört zu den zeitlichen Randbedingungen: sie
               sagt, wann es das nächste Mal wieder losgeht. -->
          <!-- Ein eingeplanter Wocheneinkauf hat seinen festen Rhythmus. -->
          <div
            v-if="task?.planSlot"
            class="flex flex-wrap items-center gap-2 text-sm"
            data-testid="plan-slot"
          >
            <span :class="rhythmEnded ? 'text-muted-foreground line-through' : ''">
              Wiederholt sich {{ task.recurrenceText }}
            </span>
            <Button
              v-if="!rhythmEnded"
              type="button"
              variant="outline"
              size="sm"
              @click="rhythmEnded = true"
            >
              Rhythmus beenden
            </Button>
            <template v-else>
              <span class="text-muted-foreground">endet beim Speichern</span>
              <Button type="button" variant="ghost" size="sm" @click="rhythmEnded = false">
                Doch nicht
              </Button>
            </template>
          </div>
          <AfterCompletionEditor v-else-if="!draftMode" v-model="afterCompletion" />
          <p
            v-if="repeatHint"
            class="flex flex-wrap items-center gap-x-1 break-words text-xs text-muted-foreground"
            data-testid="repeat-steps"
          >
            {{ repeatHint.text }}
            <button
              v-if="repeatHint.save"
              type="button"
              class="text-foreground underline underline-offset-2 max-md:min-h-11 pointer-coarse:min-h-11"
              @click="saveAsTemplate?.openForm()"
            >
              Als Vorlage speichern?
            </button>
          </p>
        </fieldset>

        <!-- Pakete, die mit diesem Gang abgeholt oder abgegeben werden. -->
        <div
          v-if="task && task.shipmentCount > 0"
          class="space-y-1 rounded-lg border px-3 py-2 text-sm"
          data-testid="task-shipments"
        >
          <p class="flex items-center gap-2">
            <Package class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {{
              task.shipmentCount === 1
                ? '1 Paket hängt an diesem Gang'
                : `${task.shipmentCount} Pakete hängen an diesem Gang`
            }}
          </p>
          <ul v-if="taskShipments.length" class="space-y-0.5 pl-6">
            <li v-for="shipment in taskShipments" :key="shipment.id">
              <button
                type="button"
                class="text-left underline-offset-2 hover:underline"
                @click="showShipment(shipment.id)"
              >
                {{ shipment.title }}
              </button>
            </li>
          </ul>
        </div>

        <FormField v-if="TAGS_ENABLED" :id="fieldId('tags')" label="Tags">
          <TagPicker v-model="form.tagIds" :allow-create="!draftMode" />
        </FormField>

        <CompletenessLine
          v-if="isEdit && !draftMode"
          :missing="shownMissing"
          :not-needed="shownNotNeeded"
          @restore="restoreField"
        />

        <FormField :id="fieldId('description')" label="Beschreibung">
          <textarea
            :id="fieldId('description')"
            v-model="form.descriptionMd"
            rows="4"
            class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            placeholder="Markdown wird unterstützt."
          />
        </FormField>

        <!-- Dieselbe Rückfrage wie beim Abhaken in der Liste. -->
        <div v-if="question" ref="questionBox" class="scroll-my-4 focus:outline-none" tabindex="-1">
          <Alert variant="warning">
            <p>{{ question.message }}</p>
            <div class="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                :loading="updateTask.isPending.value"
                @click="submit(true)"
              >
                {{ question.confirm }}
              </Button>
              <Button size="sm" variant="ghost" @click="question = null">Abbrechen</Button>
            </div>
          </Alert>
        </div>

        <div class="flex flex-wrap items-center justify-end gap-2 pt-1">
          <!-- Löschen links abgesetzt: es ist die einzige Handlung hier, die
               nicht zum Speichern gehört. -->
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
                :loading="deleteTask.isPending.value"
                @click="remove"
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
            :loading="!draftMode && (createTask.isPending.value || updateTask.isPending.value)"
          >
            {{ draftMode ? 'In Prüfliste übernehmen' : isEdit ? 'Speichern' : 'Anlegen' }}
          </Button>
        </div>
      </form>

      <!--
        Schritte, Abhängigkeiten, Verkettungen und Kommentare wirken sofort und nicht
        erst beim Speichern — deshalb stehen sie ausserhalb des Formulars.
        Bei einer noch nicht angelegten Aufgabe gäbe es nichts, woran sie
        hängen könnten.
      -->
      <div v-if="task && live" class="mt-6 space-y-6 border-t pt-5">
        <!-- Genau eine Ebene: Ein Schritt hat selbst keine. -->
        <section v-if="!task.parentTaskId">
          <h3 class="mb-2 text-sm font-medium">Schritte</h3>
          <SubtaskPanel :task="live" @open="openStep = $event" />
        </section>

        <section>
          <h3 class="mb-2 text-sm font-medium">Abhängigkeiten</h3>
          <DependencyPanel :task="live" />
        </section>

        <ChainingPanel entity-type="TASK" :entity-id="task.id" :entity-title="task.title" />

        <CommentsPanel entity-type="tasks" :entity-id="task.id" />
      </div>
    </div>
  </div>

  <!--
    Ein Schritt öffnet denselben Dialog darüber. Dieser hier bleibt stehen,
    samt allem, was darin noch nicht gespeichert ist. Als Geschwister im
    Dokument, nicht per Teleport: So liegt er über dieser Aufgabe, und eine
    Sendung, die man aus ihm öffnet, liegt weiterhin über ihm.
  -->
  <TaskDialog
    v-if="open && openStep"
    :open="true"
    :task="openStep"
    :back-label="live?.title ?? ''"
    @close="openStep = null"
  />
</template>
