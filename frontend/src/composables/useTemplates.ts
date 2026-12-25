import { COMPLETENESS_FIELDS, type CompletenessField, type TemplateDto } from '@planner/shared'
import { formatDuration } from '@/composables/useFormat'
import { TAGS_ENABLED } from '@/lib/features'
import { stepCount } from '@/lib/steps'
import { templateStepCount } from '@/lib/template-steps'

/**
 * Vorlagen im Frontend: reine Umrechnungen, ohne Vue.
 *
 * Eine Vorlage ist ein halb ausgefülltes Formular. Hier steht an einer
 * Stelle, welche Werte einer Vorlage in welches Formularfeld fallen — für
 * die Dialoge („Aus Vorlage") und für den Vorlagen-Editor in den
 * Einstellungen. Stünde das zweimal da, wiche es beim ersten neuen Feld
 * voneinander ab.
 *
 * **Werte ohne Formularfeld** (heute: `assigneeUserId`,
 * `reminderOffsetMinutes`) gehen nicht verloren. Die Dialoge reichen sie als
 * `extras` beim Anlegen mit, der Editor lässt sie beim Speichern stehen.
 */

type Payload = Record<string, unknown>

// ── Aufgaben ─────────────────────────────────────────────────────────────────

/** Die Felder des Aufgaben-Dialogs, die eine Vorlage füllen kann. */
export interface TaskTemplateFormPart {
  title: string
  descriptionMd: string
  estimatedDurationMinutes: string
  tagIds: string[]
}

const TASK_FORM_KEYS = ['title', 'descriptionMd', 'estimatedDurationMinutes', 'tagIds'] as const

/**
 * Legt eine Aufgaben-Vorlage über das Formular.
 *
 * Nur was die Vorlage **enthält**, wird überschrieben — ein leerer Titel in
 * der Vorlage löscht nicht, was schon getippt wurde. Das meint der Plan mit
 * „der Rest wird ergänzt oder überschrieben".
 */
export function applyTaskTemplate<T extends TaskTemplateFormPart>(
  form: T,
  payload: Payload,
): { form: T; extras: Payload } {
  const next = { ...form }
  if (typeof payload.title === 'string' && payload.title) next.title = payload.title
  if (typeof payload.descriptionMd === 'string') next.descriptionMd = payload.descriptionMd
  if (typeof payload.estimatedDurationMinutes === 'number') {
    next.estimatedDurationMinutes = String(payload.estimatedDurationMinutes)
  }
  if (Array.isArray(payload.tagIds)) next.tagIds = [...(payload.tagIds as string[])]
  return { form: next, extras: extrasOf(payload, TASK_FORM_KEYS) }
}

/** Der Editor in den Einstellungen: Vorlage → Eingabefelder. */
export function taskTemplateToForm(payload: Payload): TaskTemplateFormPart {
  return applyTaskTemplate(
    { title: '', descriptionMd: '', estimatedDurationMinutes: '', tagIds: [] },
    payload,
  ).form
}

/**
 * Der Editor in den Einstellungen: Eingabefelder → Vorlage.
 *
 * Leere Felder fallen weg, statt als leerer Wert gespeichert zu werden — eine
 * Vorlage mit einer leeren Dauer würde beim Anwenden eine eingetragene Dauer
 * zurücksetzen. Werte ohne Feld aus `original` bleiben stehen.
 */
export function taskFormToPayload(form: TaskTemplateFormPart, original: Payload = {}): Payload {
  const payload: Payload = extrasOf(original, TASK_FORM_KEYS)
  if (form.title.trim()) payload.title = form.title.trim()
  if (form.descriptionMd.trim()) payload.descriptionMd = form.descriptionMd.trim()
  const minutes = Number(form.estimatedDurationMinutes)
  if (form.estimatedDurationMinutes.trim() && minutes > 0) {
    payload.estimatedDurationMinutes = Math.round(minutes)
  }
  if (form.tagIds.length > 0) payload.tagIds = [...form.tagIds]
  return payload
}

// ── Termine ──────────────────────────────────────────────────────────────────

/** Die Felder des Termin-Dialogs, die eine Vorlage füllen kann. */
export interface EventTemplateFormPart {
  title: string
  descriptionMd: string
  location: string
  isAllDay: boolean
  startTime: string
  endTime: string
  travelBeforeMinutes: string
  travelAfterMinutes: string
  status: string
  blocksCapacity: boolean
  tagIds: string[]
}

const EVENT_FORM_KEYS = [
  'title',
  'descriptionMd',
  'location',
  'isAllDay',
  'durationMinutes',
  'travelBeforeMinutes',
  'travelAfterMinutes',
  'status',
  'blocksCapacity',
  'tagIds',
] as const

/**
 * Legt eine Termin-Vorlage über das Formular.
 *
 * Aus der **Länge** wird die Endzeit: Beginn plus Dauer, am selben Tag. Eine
 * Dauer, die über Mitternacht reicht, endet um 23:59 — der Dialog kennt für
 * zeitgebundene Termine nur einen Tag, und ein Ende vor dem Beginn wäre ein
 * Fehler, den erst der Server meldet.
 */
export function applyEventTemplate<T extends EventTemplateFormPart>(
  form: T,
  payload: Payload,
): { form: T; extras: Payload } {
  const next = { ...form }
  if (typeof payload.title === 'string' && payload.title) next.title = payload.title
  if (typeof payload.descriptionMd === 'string') next.descriptionMd = payload.descriptionMd
  if (typeof payload.location === 'string') next.location = payload.location
  if (typeof payload.isAllDay === 'boolean') next.isAllDay = payload.isAllDay
  if (typeof payload.travelBeforeMinutes === 'number') {
    next.travelBeforeMinutes = payload.travelBeforeMinutes
      ? String(payload.travelBeforeMinutes)
      : ''
  }
  if (typeof payload.travelAfterMinutes === 'number') {
    next.travelAfterMinutes = payload.travelAfterMinutes ? String(payload.travelAfterMinutes) : ''
  }
  if (typeof payload.status === 'string') next.status = payload.status
  if (typeof payload.blocksCapacity === 'boolean') next.blocksCapacity = payload.blocksCapacity
  if (Array.isArray(payload.tagIds)) next.tagIds = [...(payload.tagIds as string[])]
  if (typeof payload.durationMinutes === 'number' && payload.durationMinutes > 0) {
    next.endTime = addMinutesToTime(next.startTime, payload.durationMinutes)
  }
  return { form: next, extras: extrasOf(payload, EVENT_FORM_KEYS) }
}

/** Die Eingabefelder des Editors für Termin-Vorlagen. */
export interface EventTemplateEditorForm {
  title: string
  descriptionMd: string
  location: string
  isAllDay: boolean
  durationMinutes: string
  travelBeforeMinutes: string
  travelAfterMinutes: string
  status: string
  blocksCapacity: boolean
  tagIds: string[]
}

export function eventTemplateToForm(payload: Payload): EventTemplateEditorForm {
  const num = (value: unknown): string =>
    typeof value === 'number' && value > 0 ? String(value) : ''
  return {
    title: typeof payload.title === 'string' ? payload.title : '',
    descriptionMd: typeof payload.descriptionMd === 'string' ? payload.descriptionMd : '',
    location: typeof payload.location === 'string' ? payload.location : '',
    isAllDay: payload.isAllDay === true,
    durationMinutes: num(payload.durationMinutes),
    travelBeforeMinutes: num(payload.travelBeforeMinutes),
    travelAfterMinutes: num(payload.travelAfterMinutes),
    status: typeof payload.status === 'string' ? payload.status : 'PLANNED',
    blocksCapacity: payload.blocksCapacity === true,
    tagIds: Array.isArray(payload.tagIds) ? [...(payload.tagIds as string[])] : [],
  }
}

export function eventFormToPayload(form: EventTemplateEditorForm, original: Payload = {}): Payload {
  const payload: Payload = extrasOf(original, EVENT_FORM_KEYS)
  const positive = (value: string): number | null => {
    const n = Number(value)
    return value.trim() && n > 0 ? Math.round(n) : null
  }
  if (form.title.trim()) payload.title = form.title.trim()
  if (form.descriptionMd.trim()) payload.descriptionMd = form.descriptionMd.trim()
  if (form.location.trim()) payload.location = form.location.trim()
  if (form.isAllDay) {
    payload.isAllDay = true
    // Nur ganztägige Abwesenheiten setzen die Kapazität auf 0.
    if (form.blocksCapacity) payload.blocksCapacity = true
  } else {
    const duration = positive(form.durationMinutes)
    if (duration !== null) payload.durationMinutes = duration
    const before = positive(form.travelBeforeMinutes)
    const after = positive(form.travelAfterMinutes)
    if (before !== null) payload.travelBeforeMinutes = before
    if (after !== null) payload.travelAfterMinutes = after
  }
  if (form.status === 'PROVISIONAL') payload.status = 'PROVISIONAL'
  if (form.tagIds.length > 0) payload.tagIds = [...form.tagIds]
  return payload
}

// ── Anzeige ──────────────────────────────────────────────────────────────────

/** Eine Zeile Zusammenfassung für die Liste in den Einstellungen. */
export function describeTemplate(template: Pick<TemplateDto, 'entityType' | 'items'>): string {
  const payload = (template.items[0]?.payload ?? {}) as Payload
  const parts: string[] = []
  if (typeof payload.title === 'string' && payload.title) parts.push(`„${payload.title}"`)

  if (template.entityType === 'TASK') {
    if (typeof payload.estimatedDurationMinutes === 'number') {
      parts.push(formatDuration(payload.estimatedDurationMinutes))
    }
    const steps = templateStepCount(template)
    if (steps > 0) parts.push(stepCount(steps))
  } else {
    if (payload.isAllDay === true) parts.push('ganztägig')
    if (typeof payload.durationMinutes === 'number')
      parts.push(formatDuration(payload.durationMinutes))
    if (typeof payload.location === 'string' && payload.location) parts.push(payload.location)
    const travel =
      Number(payload.travelBeforeMinutes ?? 0) + Number(payload.travelAfterMinutes ?? 0)
    if (travel > 0) parts.push(`${formatDuration(travel)} Reisezeit`)
    if (payload.status === 'PROVISIONAL') parts.push('provisorisch')
  }
  // «Nicht nötig» (Vervollständigen): geht beim Anwenden als Wert ohne Feld mit.
  if (Array.isArray(payload.notNeeded) && payload.notNeeded.length > 0) {
    const words: Record<string, string> = { DURATION: 'Dauer', DEADLINE: 'Frist', PLACE: 'Ort' }
    parts.push(
      `Nicht nötig: ${(payload.notNeeded as unknown[]).map((field) => words[String(field)] ?? String(field)).join(', ')}`,
    )
  }
  if (TAGS_ENABLED && Array.isArray(payload.tagIds) && payload.tagIds.length > 0) {
    parts.push(payload.tagIds.length === 1 ? '1 Tag' : `${payload.tagIds.length} Tags`)
  }
  return parts.length > 0 ? parts.join(' · ') : 'ohne Werte'
}

// ── Intern ───────────────────────────────────────────────────────────────────

function extrasOf(payload: Payload, known: readonly string[]): Payload {
  return Object.fromEntries(Object.entries(payload).filter(([key]) => !known.includes(key)))
}

/** `HH:MM` plus Minuten, gekappt bei 23:59. */
export function addMinutesToTime(time: string, minutes: number): string {
  const match = /^(\d{2}):(\d{2})$/.exec(time)
  if (!match) return time
  const total = Math.min(Number(match[1]) * 60 + Number(match[2]) + minutes, 23 * 60 + 59)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

// ── Orte und «Nicht nötig» im Vorlagen-Editor ───────────────────────────────

/** Was eine Vorlage an Orten und Ignoriert-Marken trägt (Entwurf Orte, 8). */
export interface TemplatePlaces {
  /** Aufgabe: mögliche Orte. */
  placeIds: string[]
  /** Termin: der Ort aus der Liste (mit `location` als Text). */
  placeId: string | null
  /** «Nicht nötig: Dauer · Frist · Ort» (Termine: nur Ort). */
  notNeeded: CompletenessField[]
}

export function templatePlaces(payload: Payload): TemplatePlaces {
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
  return {
    placeIds: strings(payload.placeIds),
    placeId: typeof payload.placeId === 'string' ? payload.placeId : null,
    notNeeded: strings(payload.notNeeded).filter((field): field is CompletenessField =>
      (COMPLETENESS_FIELDS as readonly string[]).includes(field),
    ),
  }
}

/**
 * Orte und Marken in die Nutzlast: leere fallen weg (wie leere Felder), bei
 * Terminen nur der Ort und die Marke «Ort». Ein Ort ohne Text ist keiner.
 */
export function withTemplatePlaces(
  payload: Payload,
  entityType: 'TASK' | 'EVENT',
  places: TemplatePlaces,
): Payload {
  const next: Payload = { ...payload }
  delete next.placeIds
  delete next.placeId
  delete next.notNeeded
  if (entityType === 'TASK') {
    if (places.placeIds.length > 0) next.placeIds = [...places.placeIds]
    const marks = COMPLETENESS_FIELDS.filter((field) => places.notNeeded.includes(field))
    if (marks.length > 0) next.notNeeded = marks
  } else {
    if (places.placeId && typeof next.location === 'string' && next.location.trim()) {
      next.placeId = places.placeId
    }
    if (places.notNeeded.includes('PLACE')) next.notNeeded = ['PLACE']
  }
  return next
}
