import { CLOSED_STATUS_CATEGORIES, type StatusCategory } from '../constants.js'

/**
 * Ein Status, wie ihn Regeln, Filter und Ansichten brauchen.
 *
 * Der Name ist frei wählbar, die **Kategorie** ist Pflicht. Nur sie erlaubt
 * projektübergreifende Ansichten und Automatisierungsregeln: bei frei
 * benannten Status wüsste sonst niemand mehr, was „erledigt" heisst.
 */
export interface StatusRef {
  id: string
  name: string
  category: StatusCategory
  sortOrder: number
}

/** Zählt als abgeschlossen — erledigt oder abgebrochen. */
export function isClosed(category: StatusCategory): boolean {
  return CLOSED_STATUS_CATEGORIES.includes(category)
}

/** Zählt als offen: alles, was noch Arbeit bedeutet. */
export function isOpen(category: StatusCategory): boolean {
  return !isClosed(category)
}

/** Kategorien, in die eine blockierte Aufgabe nicht wechseln darf. */
const BLOCKED_TARGET_CATEGORIES: readonly StatusCategory[] = ['ACTIVE', 'DONE']

/** Eine Aufgabe, die diese Aufgabe blockiert. */
export interface BlockerRef {
  taskId: string
  title: string
  category: StatusCategory
}

export type TransitionVerdict =
  | { allowed: true; overridden: boolean }
  | { allowed: false; reason: string; blockers: BlockerRef[] }

/**
 * Prüft die Statussperre aus den Abhängigkeiten.
 *
 * „A ist offen" heisst: A's Status hat eine Kategorie ausserhalb von
 * DONE/CANCELLED. Der Vergleich läuft bewusst über die Kategorie und nicht
 * über den Status selbst — sonst würde die Sperre brechen, sobald zwei
 * Projekte unterschiedlich benannte Status verwenden.
 *
 * Der Übergang in eine *offene* Kategorie bleibt immer erlaubt: eine
 * blockierte Aufgabe wieder auf „Offen" zu setzen darf nie scheitern.
 */
export function canTransitionStatus(params: {
  targetCategory: StatusCategory
  blockers: readonly BlockerRef[]
  /** Setzt der Benutzer die Sperre bewusst ausser Kraft? */
  override?: boolean
}): TransitionVerdict {
  const { targetCategory, blockers, override = false } = params

  if (!BLOCKED_TARGET_CATEGORIES.includes(targetCategory)) {
    return { allowed: true, overridden: false }
  }

  const openBlockers = blockers.filter((blocker) => isOpen(blocker.category))
  if (openBlockers.length === 0) return { allowed: true, overridden: false }
  if (override) return { allowed: true, overridden: true }

  const names = openBlockers.map((blocker) => `„${blocker.title}“`).join(', ')
  return {
    allowed: false,
    reason:
      openBlockers.length === 1
        ? `Diese Aufgabe ist blockiert durch ${names}.`
        : `Diese Aufgabe ist blockiert durch ${openBlockers.length} offene Aufgaben: ${names}.`,
    blockers: openBlockers,
  }
}

/**
 * Bildet einen Status auf ein (geändertes) Status-Set ab.
 *
 * Entfernt jemand einen Status aus dem Set des Mandanten, brauchen die
 * Aufgaben darin einen neuen. Abgebildet wird über die Kategorie: erster
 * Status derselben Kategorie nach `sortOrder`.
 *
 * Gibt es keinen Kandidaten, fällt die Abbildung auf den ersten OPEN-Status
 * zurück. Jedes Set muss per Datenbank-Constraint mindestens je einen OPEN-
 * und DONE-Status haben, deshalb kann dieser Rückfall nicht ins Leere laufen.
 */
export function mapStatusByCategory(
  current: Pick<StatusRef, 'category'>,
  targetSet: readonly StatusRef[],
): { status: StatusRef; exact: boolean } {
  if (targetSet.length === 0) {
    throw new Error('Das Ziel-Status-Set ist leer — das verhindert ein Datenbank-Constraint.')
  }

  const byOrder = [...targetSet].sort((a, b) => a.sortOrder - b.sortOrder)

  const sameCategory = byOrder.find((status) => status.category === current.category)
  if (sameCategory) return { status: sameCategory, exact: true }

  const fallback = byOrder.find((status) => status.category === 'OPEN') ?? byOrder[0]!
  return { status: fallback, exact: false }
}

/**
 * Prüft, ob ein Status-Set die Mindestanforderungen erfüllt.
 *
 * Ohne OPEN und DONE lässt sich weder eine neue Aufgabe anlegen noch eine
 * abschliessen — und die Abbildung beim Entfernen eines Status hätte keinen Anker.
 */
export function validateStatusSet(statuses: readonly Pick<StatusRef, 'category'>[]): string[] {
  const problems: string[] = []
  const categories = new Set(statuses.map((status) => status.category))

  if (statuses.length === 0) problems.push('Ein Status-Set braucht mindestens einen Status.')
  if (!categories.has('OPEN')) {
    problems.push('Ein Status-Set braucht mindestens einen Status der Kategorie „Offen“.')
  }
  if (!categories.has('DONE')) {
    problems.push('Ein Status-Set braucht mindestens einen Status der Kategorie „Erledigt“.')
  }
  return problems
}

/** Erster Status einer Kategorie nach Reihenfolge — für Vorbelegungen. */
export function firstStatusOfCategory(
  statuses: readonly StatusRef[],
  category: StatusCategory,
): StatusRef | undefined {
  return [...statuses]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .find((s) => s.category === category)
}
