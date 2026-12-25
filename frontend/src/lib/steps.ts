import {
  describeReadyAt,
  describeWait,
  isOpen,
  isWaiting,
  openBlockersOf,
  openEffort,
  stepFlowAt,
  type StatusCategory,
  type StepBlocker,
  type StepInput,
  type TaskDto,
} from '@planner/shared'
import { ApiError } from '@/api/client'
import { formatDuration } from '@/composables/useFormat'

/**
 * Texte zu den Schritten einer Aufgabe (`docs/entwurf-mehrteilige-aufgaben.md`,
 * 7.1, 7.2, 17 und 18), einzige Quelle für Liste, Board und Aufgabendialog.
 * Die Logik dahinter teilt sich die Oberfläche mit dem Server
 * (`shared/src/tasks/steps.ts`).
 *
 * Ob etwas wartet, folgt immer aus `readyAt` und `now` (`useNow`), nie aus dem
 * Stand der letzten Antwort: So springt die Anzeige um, wenn die Zeit um ist.
 */

/** «1 Schritt», «3 Schritte». */
export function stepCount(count: number): string {
  return count === 1 ? '1 Schritt' : `${count} Schritte`
}

/**
 * Wie ein Schritt am vorherigen hängt, wo es nur zu lesen ist (Vorlage, Karte
 * des Diktats): leer = lose, «nach vorherigem» oder «nach vorherigem ·
 * Wartezeit 1 h 30 min».
 */
export function stepOrderText(after: number | null): string {
  if (after === null) return ''
  return after > 0 ? `nach vorherigem · Wartezeit ${describeWait(after)}` : 'nach vorherigem'
}

/** «ab 11:10», an einem anderen Tag «ab Fr. 25.12., 08:10». */
export function readyText(readyAt: string, now: Date): string {
  return `ab ${describeReadyAt(readyAt, now)}`
}

export interface StepsSummary {
  text: string
  /** «ab 11:10», wenn der genannte Schritt noch wartet. Getrennt, damit ein langer Titel sie nicht abschneidet. */
  ready: string | null
}

/**
 * Der Stand an der Elternaufgabe: bei einem Ablauf der nächste Schritt (ist
 * keiner bereit, der früheste wartende), bei einer Checkliste und wenn nichts
 * mehr offen ist «2/5 Schritte». `null` ohne Schritte.
 */
export function stepsSummary(
  task: Pick<TaskDto, 'subtaskCount' | 'openSubtaskCount' | 'stepFlow'>,
  now: Date,
): StepsSummary | null {
  const { subtaskCount: count, openSubtaskCount: open } = task
  if (count === 0) return null
  if (!task.stepFlow || open === 0) {
    return { text: `${count - open}/${count} Schritte`, ready: null }
  }
  const flow = stepFlowAt(task.stepFlow, now)
  if (flow.readyCount > 1) return { text: `${flow.readyCount} Schritte bereit`, ready: null }
  const waiting = flow.next ? undefined : flow.waiting[0]
  const step = flow.next ?? waiting
  if (!step) return { text: 'Kein Schritt bereit', ready: null }
  return {
    text: `Schritt ${step.position}/${count}: ${step.title}`,
    ready: waiting ? readyText(waiting.readyAt, now) : null,
  }
}

/** Worauf eine Aufgabe jetzt wartet. Eine erledigte oder abgebrochene wartet auf nichts mehr. */
export function currentBlockers(
  task: Pick<StepInput, 'statusCategory' | 'blockedBy'>,
): StepBlocker[] {
  return isOpen(task.statusCategory) ? openBlockersOf(task) : []
}

type Waitable = Pick<StepInput, 'statusCategory' | 'blockedBy' | 'readyAt'>

/** Läuft nur noch die Zeit? Solange ein Vorgänger offen ist, hat sie nicht begonnen. */
export function isTaskWaiting(task: Waitable, now: Date): task is Waitable & { readyAt: string } {
  return (
    isOpen(task.statusCategory) && openBlockersOf(task).length === 0 && isWaiting(task.readyAt, now)
  )
}

/**
 * Worauf ein offener Schritt wartet: «nach: Planen, Material kaufen», danach
 * «ab 11:10», solange die Wartezeit läuft. `null`, wenn er bereit ist.
 */
export function waitingText(step: Waitable, now: Date): string | null {
  const blockers = currentBlockers(step)
  if (blockers.length > 0) return `nach: ${blockerTitles(blockers)}`
  return isTaskWaiting(step, now) ? readyText(step.readyAt, now) : null
}

export function blockerTitles(blockers: readonly Pick<StepBlocker, 'title'>[]): string {
  return blockers.map((blocker) => blocker.title).join(', ')
}

/**
 * «4 Schritte · noch 35 min». Fehlt bei einigen offenen Schritten die Dauer,
 * sagt der Kopf das, statt eine zu genaue Summe zu nennen.
 */
export function stepsHeading(
  steps: ReadonlyArray<Pick<StepInput, 'statusCategory' | 'estimatedDurationMinutes'>>,
): string {
  const count = stepCount(steps.length)
  const effort = openEffort(steps)
  if (!effort) return count
  const minutes = formatDuration(effort.minutes)
  return effort.missing > 0
    ? `${count} · noch mindestens ${minutes}, ${effort.missing} ohne Dauer`
    : `${count} · noch ${minutes}`
}

/** «Planen · Umzug»: wo für den Titel der Elternaufgabe keine eigene Zeile Platz hat. */
export function titleWithParent(title: string, parentTitle: string | null | undefined): string {
  return parentTitle ? `${title} · ${parentTitle}` : title
}

/** Ein Hinweis unter den Schritten: ein fester Satz, oder ab wann ein Schritt bereit ist. */
export type StepNote = { text: string } | { waitingId: string }

/**
 * Der Satz zum Hinweis. Die Uhrzeit kommt aus dem jetzigen Stand, nicht aus dem
 * von damals: Sonst widerspräche er der Zeile, wenn sich die Wartezeit ändert.
 * Leer, sobald der Schritt nicht mehr wartet.
 */
export function stepNoteText(note: StepNote, steps: readonly StepInput[], now: Date): string {
  if ('text' in note) return note.text
  const step = steps.find((entry) => entry.id === note.waitingId)
  return step && isTaskWaiting(step, now)
    ? `«${step.title}» ist ${readyText(step.readyAt, now)} bereit.`
    : ''
}

/** Nach dem Abhaken von `doneId`: wessen Wartezeit damit begonnen hat. */
export function startedWaitNotes(
  steps: readonly StepInput[],
  doneId: string,
  now: Date,
): StepNote[] {
  return steps.flatMap((step) =>
    isTaskWaiting(step, now) && step.blockedBy.some((blocker) => blocker.id === doneId)
      ? [{ waitingId: step.id }]
      : [],
  )
}

/**
 * Was das Löschen eines Schritts für seine Nachfolger heisst. Der Server
 * überbrückt die Lücke: Sie warten dann auf dessen Vorgänger. Verglichen wird
 * der Stand davor mit dem neu geladenen. Leer, wenn sich für niemanden etwas
 * ändert.
 */
export function removedStepNotes(
  before: readonly StepInput[],
  after: readonly StepInput[],
  removed: Pick<StepInput, 'id' | 'title'>,
  now: Date,
): StepNote[] {
  const notes: StepNote[] = []
  const released: string[] = []
  for (const old of before) {
    const step = after.find((entry) => entry.id === old.id)
    if (!step || !old.blockedBy.some((blocker) => blocker.id === removed.id)) continue
    const known = new Set(currentBlockers(old).map((blocker) => blocker.id))
    const blockers = currentBlockers(step)
    if (blockers.some((blocker) => !known.has(blocker.id))) {
      notes.push({
        text: `«${step.title}» wartet jetzt auf ${namesOf(blockers.map((b) => b.title))}.`,
      })
    } else if (isTaskWaiting(step, now) && step.readyAt !== old.readyAt) {
      notes.push({ waitingId: step.id })
    } else if (isTaskWaiting(old, now) && blockers.length === 0 && !isTaskWaiting(step, now)) {
      // Seine Wartezeit galt nach dem gelöschten, schon erledigten Schritt.
      notes.push({ text: `«${step.title}» ist jetzt bereit.` })
    } else if (known.has(removed.id)) {
      released.push(`«${step.title}»`)
    }
  }
  if (released.length > 0) {
    notes.push({
      text: `${released.join(', ')} ${released.length === 1 ? 'wartet' : 'warten'} nicht mehr auf «${removed.title}».`,
    })
  }
  return notes
}

/** «A», «A» und «B», «A», «B» und «C». */
function namesOf(titles: readonly string[]): string {
  const names = titles.map((title) => `«${title}»`)
  const last = names.pop() ?? ''
  return names.length > 0 ? `${names.join(', ')} und ${last}` : last
}

/** Der Hinweis, wenn eine wartende Aufgabe trotzdem auf «in Arbeit» geht; sonst `null`. */
export function startedEarlyText(
  before: Waitable & Pick<StepInput, 'title'>,
  category: StatusCategory,
  now: Date,
): string | null {
  if (category !== 'ACTIVE' || before.statusCategory === 'ACTIVE') return null
  if (!isTaskWaiting(before, now)) return null
  return `«${before.title}» ist erst ${readyText(before.readyAt, now)} bereit.`
}

export interface OverrideQuestion {
  message: string
  /** Der Knopf, der sie bejaht. */
  confirm: string
  /** Ab dann erübrigt sie sich (`useTimedQuestion`). */
  until: string | null
}

/**
 * Die Rückfrage zu einer Absage, die sich mit `overrideDependencyLock`
 * übergehen lässt: offene Vorgänger oder eine laufende Wartezeit. `null` bei
 * allen anderen Fehlern. `confirm` ist der Knopf bei offenen Vorgängern; bei
 * der Wartezeit heisst er überall wie die Frage.
 */
export function overrideQuestion(
  error: unknown,
  now: Date,
  confirm: string,
): OverrideQuestion | null {
  if (!(error instanceof ApiError)) return null
  if (error.code === 'BLOCKED_BY_DEPENDENCY') {
    return { message: error.message, confirm, until: null }
  }
  if (error.code !== 'WAITING_UNTIL') return null
  return {
    message: error.readyAt
      ? `Erst ${readyText(error.readyAt, now)} bereit. Trotzdem erledigen?`
      : error.message,
    confirm: 'Trotzdem erledigen',
    // Geht die Uhr des Geräts vor, bleibt die Frage stehen, statt nie zu erscheinen.
    until: isWaiting(error.readyAt ?? null, now) ? (error.readyAt ?? null) : null,
  }
}

/** Ist «nach vorherigem» an? Eine Kante zum direkt vorherigen Geschwister. */
export function followsPrevious(
  steps: ReadonlyArray<Pick<StepInput, 'id' | 'blockedBy'>>,
  index: number,
): boolean {
  const previous = steps[index - 1]
  return Boolean(previous && steps[index]?.blockedBy.some((blocker) => blocker.id === previous.id))
}
