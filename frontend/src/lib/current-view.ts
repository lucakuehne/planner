/**
 * Die Aufgabenlisten der Ansicht «Aktuell» (früher «Heute»).
 *
 * Der Server liefert für heute und morgen nur Chips (Id, Titel, Datum); die
 * Zeilen brauchen die volle Aufgabe. Hier wird zugeordnet — rein, ohne Vue,
 * damit die Regeln testbar sind:
 *
 * - **Überfällig** gehört zu heute: alles aus `overdueTasks` und jede heute
 *   fällige Aufgabe, deren Frist schon verstrichen ist.
 * - **Morgen** zeigt nur, was morgen fällig ist. Eine Aufgabe steht nie
 *   zweimal; was heute schon erscheint, fehlt morgen.
 * - Die Reihenfolge ist die der Chips (nach Frist aufsteigend). Aufgaben, die
 *   (noch) nicht geladen sind, fallen still weg und erscheinen beim nächsten
 *   Abruf.
 * - **Bereit** ist ein Schritt, dessen Wartezeit vorbei ist, auch ohne Datum;
 *   hat er einen eigenen späteren Tag, erscheint er erst dort. Was noch läuft,
 *   steht als ruhige Zeile da (`runningWaits`) und sonst nirgends. Beides folgt
 *   aus der Uhr des Geräts, der Wechsel braucht keinen neuen Abruf.
 */
import { describeReadyAt, isReadyOn, isWaiting, type StepWaitDto } from '@planner/shared'

export interface AgendaChip {
  taskId: string
}

export interface AgendaTask {
  id: string
  isOverdue: boolean
}

export interface AgendaChips {
  dueToday: readonly AgendaChip[]
  overdue: readonly AgendaChip[]
  /** Bereit gewordene Schritte (`readySteps`). */
  ready: readonly AgendaChip[]
  dueTomorrow: readonly AgendaChip[]
  /** Aufgaben mit laufender Wartezeit: Sie stehen schon in deren Zeile. */
  running: readonly AgendaChip[]
}

export interface AgendaTasks<T> {
  overdue: T[]
  dueToday: T[]
  ready: T[]
  dueTomorrow: T[]
}

export function agendaTasks<T extends AgendaTask>(
  chips: AgendaChips,
  tasks: readonly T[],
): AgendaTasks<T> {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const seen = new Set(chips.running.map((chip) => chip.taskId))
  const pick = (list: readonly AgendaChip[]): T[] => {
    const out: T[] = []
    for (const chip of list) {
      const task = byId.get(chip.taskId)
      if (!task || seen.has(task.id)) continue
      seen.add(task.id)
      out.push(task)
    }
    return out
  }

  const overdueChips = pick(chips.overdue)
  const today = pick(chips.dueToday)
  const ready = pick(chips.ready)
  return {
    overdue: [...overdueChips, ...[...today, ...ready].filter((task) => task.isOverdue)],
    dueToday: today.filter((task) => !task.isOverdue),
    ready: ready.filter((task) => !task.isOverdue),
    dueTomorrow: pick(chips.dueTomorrow),
  }
}

/** Schritte, deren Wartezeit vorbei ist, für «Heute»; der zuerst bereite zuerst. */
export function readySteps(waits: readonly StepWaitDto[], now: Date, today: string): AgendaChip[] {
  return byReadyAt(waits.filter((wait) => isReadyOn(wait, now, today)))
}

/** «Wäsche waschen · läuft bis 11:10 · danach: In den Trockner». */
export interface RunningWait {
  key: string
  /** Was ein Tipp öffnet: die Elternaufgabe, sonst die wartende Aufgabe selbst. */
  openId: string
  title: string
  /** Was wartet; mehrere Schritte derselben Aufgabe zur selben Zeit stehen zusammen. */
  tasks: Array<{ taskId: string; title: string }>
  readyAt: string
}

export function runningWaits(waits: readonly StepWaitDto[], now: Date): RunningWait[] {
  const lines = new Map<string, RunningWait>()
  for (const wait of byReadyAt(waits.filter((entry) => isWaiting(entry.readyAt, now)))) {
    const openId = wait.parentId ?? wait.taskId
    const key = `${openId} ${wait.readyAt}`
    const line = lines.get(key) ?? {
      key,
      openId,
      // Ohne Elternaufgabe sagt der Vorgänger, was gerade läuft.
      title: wait.parentTitle ?? wait.afterTitle,
      tasks: [],
      readyAt: wait.readyAt,
    }
    line.tasks.push({ taskId: wait.taskId, title: wait.title })
    lines.set(key, line)
  }
  return [...lines.values()]
}

/** Alles nach dem Titel; unter einer Stunde auch, wie lange es noch geht. */
export function runningWaitText(
  { readyAt, tasks }: Pick<RunningWait, 'readyAt' | 'tasks'>,
  now: Date,
): string {
  const parts = [
    `läuft bis ${describeReadyAt(readyAt, now)}`,
    `danach: ${tasks.map((task) => task.title).join(', ')}`,
  ]
  const minutesLeft = Math.ceil((Date.parse(readyAt) - now.getTime()) / 60_000)
  if (minutesLeft < 60) parts.push(`noch ${minutesLeft} min`)
  return parts.join(' · ')
}

/** Stabil: Bei gleicher Zeit bleibt die Reihenfolge des Servers. */
function byReadyAt(waits: readonly StepWaitDto[]): StepWaitDto[] {
  return [...waits].sort((a, b) => Date.parse(a.readyAt) - Date.parse(b.readyAt))
}
