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
 */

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
  dueTomorrow: readonly AgendaChip[]
}

export interface AgendaTasks<T> {
  overdue: T[]
  dueToday: T[]
  dueTomorrow: T[]
}

export function agendaTasks<T extends AgendaTask>(
  chips: AgendaChips,
  tasks: readonly T[],
): AgendaTasks<T> {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const seen = new Set<string>()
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
  return {
    overdue: [...overdueChips, ...today.filter((task) => task.isOverdue)],
    dueToday: today.filter((task) => !task.isOverdue),
    dueTomorrow: pick(chips.dueTomorrow),
  }
}
