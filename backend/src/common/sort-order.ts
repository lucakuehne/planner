/**
 * Fractional Indexing für Sortierreihenfolgen.
 *
 * Statt fortlaufender Ganzzahlen wird zwischen zwei Nachbarn die Mitte
 * gewählt. Ein Element umzusortieren berührt damit **genau eine Zeile** —
 * bei Ganzzahlen müsste die halbe Liste neu nummeriert werden, was bei
 * Drag&Drop im Board jedes Mal einen Schwall Schreibvorgänge auslöste.
 *
 * Der Wert liegt als `numeric(20,10)` in der Datenbank und kommt als String
 * zurück, damit die Genauigkeit nicht über `number` verlorengeht.
 */

/** Abstand zwischen zwei frisch angehängten Elementen. */
const STEP = 1000

/** Kleinster sinnvoller Abstand, bevor neu verteilt werden muss. */
const MIN_GAP = 1e-6

export const SORT_ORDER_START = STEP

/**
 * Position zwischen zwei Nachbarn.
 *
 * `before`/`after` sind die Sortierwerte der Nachbarn, `null` für „ist der
 * Rand". Der Rückgabewert ist eine Zahl mit höchstens zehn Nachkommastellen.
 */
export function orderBetween(before: number | null, after: number | null): number {
  if (before === null && after === null) return SORT_ORDER_START
  if (before === null) return round(after! - STEP)
  if (after === null) return round(before + STEP)

  if (after - before < MIN_GAP) {
    // Der Platz ist aufgebraucht. Der Aufrufer muss die betroffene Liste neu
    // verteilen; ein stillschweigend gleicher Wert wäre schlimmer, weil die
    // Reihenfolge dann von der Datenbank abhinge.
    throw new SortOrderExhaustedError(before, after)
  }
  return round((before + after) / 2)
}

export class SortOrderExhaustedError extends Error {
  constructor(
    readonly before: number,
    readonly after: number,
  ) {
    super(
      `Zwischen ${before} und ${after} ist kein Platz mehr. ` +
        'Die Liste muss neu verteilt werden.',
    )
    this.name = 'SortOrderExhaustedError'
  }
}

/** numeric(20,10): mehr als zehn Nachkommastellen gehen ohnehin verloren. */
function round(value: number): number {
  return Math.round(value * 1e10) / 1e10
}

/** Neue, gleichmässig verteilte Werte für eine ganze Liste. */
export function redistribute(count: number): number[] {
  return Array.from({ length: count }, (_, index) => (index + 1) * STEP)
}

/** numeric kommt als String aus PostgreSQL — hier die einzige Umwandlung. */
export function toSortNumber(value: string | number | null | undefined): number {
  if (value === null || value === undefined) return 0
  return typeof value === 'number' ? value : Number.parseFloat(value)
}

// ── Aufgaben platzieren ──────────────────────────────────────────────────────

/**
 * Wohin eine Aufgabe in ihrer Geschwistergruppe kommt.
 *
 * - `{ after: null }`: ganz nach oben.
 * - `{ after: id }`: direkt hinter diese Aufgabe.
 * - `{ before: id }`: direkt vor diese Aufgabe.
 * - `{ before: null }` oder `{}`: ganz nach unten (neue Aufgaben).
 */
export interface TaskPlacement {
  after?: string | null
  before?: string | null
}

/** Die Gruppe, in der geordnet wird: oberste Ebene eines Mandanten oder Unteraufgaben einer Aufgabe. */
export interface TaskGroup {
  workspaceId: string
  parentTaskId: string | null
  /** Die Aufgabe, die platziert wird — beim Umsortieren; sie zählt nicht als ihre eigene Nachbarin. */
  taskId?: string | null
}

/** Die Zielaufgabe liegt nicht in derselben Gruppe (oder gibt es nicht). */
export class SortTargetNotFoundError extends Error {
  constructor() {
    super('Die Zielaufgabe gibt es in dieser Liste nicht.')
    this.name = 'SortTargetNotFoundError'
  }
}

/** Was eine Neuverteilung meldet: welche Gruppe neu nummeriert wurde. */
export interface TaskPlacementResult {
  sortOrder: number
  /** `true`, wenn die Gruppe neu verteilt werden musste (eine Lücke war aufgebraucht). */
  redistributed: boolean
}

interface SortDb {
  query<T = unknown>(sql: string, parameters?: unknown[]): Promise<T>
}

/**
 * Der eine Weg, einer Aufgabe einen Platz zu geben (`docs/entwurf-orte-
 * reihenfolge-nachfragen.md`, 6.2) — für Anlegen, Umsortieren, Board und
 * Serien-Folgeaufgabe.
 *
 * 1. **Sperre je Gruppe** (`pg_advisory_xact_lock`): zwei Geräte, die
 *    gleichzeitig ans Ende anhängen, bekämen sonst denselben Wert. Die
 *    Sperre hält bis zum Ende der Transaktion.
 * 2. **Nur die zwei Nachbarn** werden gelesen (`LIMIT 1` je Richtung über
 *    `ix_tasks_order`), nicht die ganze Gruppe.
 * 3. **Aufgebrauchte Lücke:** Statt eines 500 wird die Gruppe in derselben
 *    Transaktion neu verteilt (Abstände 1000, rohes SQL ohne `updated_at`,
 *    ohne Verlauf und Signale) und nochmals gerechnet.
 *
 * Geordnet wird überall nach `(sort_order, id)`: ein Gleichstand (etwa aus
 * der Zeit vor der Sperre) ist damit eindeutig, und `orderBetween` bemerkt
 * ihn als aufgebrauchte Lücke.
 */
export async function placeTask(
  db: SortDb,
  group: TaskGroup,
  placement: TaskPlacement = {},
): Promise<TaskPlacementResult> {
  await lockTaskGroup(db, group)
  try {
    return { sortOrder: await computePlace(db, group, placement), redistributed: false }
  } catch (error) {
    if (!(error instanceof SortOrderExhaustedError)) throw error
  }
  await redistributeTaskGroup(db, group)
  return { sortOrder: await computePlace(db, group, placement), redistributed: true }
}

/** Sperrt die Geschwistergruppe bis zum Ende der Transaktion. */
export async function lockTaskGroup(db: SortDb, group: TaskGroup): Promise<void> {
  await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
    `task-order:${group.workspaceId}:${group.parentTaskId ?? 'root'}`,
  ])
}

/**
 * Verteilt eine Geschwistergruppe neu: Abstände 1000 in der bisherigen
 * Reihenfolge. Rohes SQL — `updated_at` bleibt, wie es ist (sonst gälte ein
 * unberührter Serien-Nachfolger plötzlich als bearbeitet).
 */
export async function redistributeTaskGroup(db: SortDb, group: TaskGroup): Promise<void> {
  const { clause, params } = groupClause(group)
  await db.query(
    `UPDATE tasks t SET sort_order = r.n * ${STEP}
       FROM (SELECT id, row_number() OVER (ORDER BY sort_order, id) AS n
               FROM tasks WHERE ${clause}) r
      WHERE t.id = r.id AND t.sort_order IS DISTINCT FROM r.n * ${STEP}`,
    params,
  )
}

function groupClause(group: TaskGroup): { clause: string; params: unknown[] } {
  const params: unknown[] = [group.workspaceId]
  let clause = 'workspace_id = $1 AND deleted_at IS NULL'
  if (group.parentTaskId === null) clause += ' AND parent_task_id IS NULL'
  else {
    params.push(group.parentTaskId)
    clause += ` AND parent_task_id = $${params.length}`
  }
  return { clause, params }
}

interface Neighbour {
  id: string
  sort_order: string
}

async function computePlace(
  db: SortDb,
  group: TaskGroup,
  placement: TaskPlacement,
): Promise<number> {
  const { clause, params } = groupClause(group)
  const self = group.taskId ?? null
  const selfClause = self ? ` AND id <> $${params.length + 1}` : ''
  const base = self ? [...params, self] : params

  const edge = async (direction: 'ASC' | 'DESC'): Promise<number | null> => {
    const rows = await db.query<Neighbour[]>(
      `SELECT id, sort_order FROM tasks WHERE ${clause}${selfClause}
        ORDER BY sort_order ${direction}, id ${direction} LIMIT 1`,
      base,
    )
    return rows[0] ? toSortNumber(rows[0].sort_order) : null
  }

  /** Die Nachbarin hinter (`>`) bzw. vor (`<`) einer Zielaufgabe. */
  const beside = async (target: Neighbour, side: '>' | '<'): Promise<number | null> => {
    const n = base.length
    const rows = await db.query<Neighbour[]>(
      `SELECT id, sort_order FROM tasks WHERE ${clause}${selfClause}
          AND (sort_order, id) ${side} ($${n + 1}::numeric, $${n + 2}::uuid)
        ORDER BY sort_order ${side === '>' ? 'ASC' : 'DESC'}, id ${side === '>' ? 'ASC' : 'DESC'}
        LIMIT 1`,
      [...base, target.sort_order, target.id],
    )
    return rows[0] ? toSortNumber(rows[0].sort_order) : null
  }

  const target = async (id: string): Promise<Neighbour> => {
    if (id === self || !UUID.test(id)) throw new SortTargetNotFoundError()
    const rows = await db.query<Neighbour[]>(
      `SELECT id, sort_order FROM tasks WHERE ${clause} AND id = $${params.length + 1}`,
      [...params, id],
    )
    if (!rows[0]) throw new SortTargetNotFoundError()
    return rows[0]
  }

  if (placement.after !== undefined) {
    if (placement.after === null) return orderBetween(null, await edge('ASC'))
    const anchor = await target(placement.after)
    return orderBetween(toSortNumber(anchor.sort_order), await beside(anchor, '>'))
  }
  if (placement.before !== undefined && placement.before !== null) {
    const anchor = await target(placement.before)
    return orderBetween(await beside(anchor, '<'), toSortNumber(anchor.sort_order))
  }
  return orderBetween(await edge('DESC'), null)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Nach dem Wiederherstellen aus dem Papierkorb: Die Aufgabe behält ihren
 * alten Platz (Rückgängig soll zurückstellen, nicht umordnen). Nur wenn
 * inzwischen eine andere Aufgabe genau denselben Wert trägt — das Ende der
 * Gruppe zählt den Papierkorb nicht mit, eine neue Aufgabe bekommt also leicht
 * den Wert einer gelöschten —, kommt sie ans Ende. Sonst entschiede die `id`
 * zufällig über die Reihenfolge.
 */
export async function separateRestoredTask(
  db: SortDb,
  group: TaskGroup & { taskId: string },
): Promise<void> {
  await lockTaskGroup(db, group)
  const { clause, params } = groupClause(group)
  const n = params.length
  const clash = await db.query<unknown[]>(
    `SELECT 1 FROM tasks WHERE ${clause} AND id <> $${n + 1}
        AND sort_order = (SELECT sort_order FROM tasks WHERE id = $${n + 1})
      LIMIT 1`,
    [...params, group.taskId],
  )
  if (!clash.length) return
  const { sortOrder } = await placeTask(db, group, {})
  await db.query(`UPDATE tasks SET sort_order = $2 WHERE id = $1`, [group.taskId, sortOrder])
}
