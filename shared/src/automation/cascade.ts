import { DEFAULT_AUTOMATION_LIMITS, type AutomationLimits } from './limits.js'

/**
 * Der Schleifen- und Kaskadenschutz.
 *
 * Das grösste Risiko dieser Stufe steht so im Plan: eine fehlkonfigurierte
 * Regel kann **still** Daten verändern. Zwei Regeln, die sich gegenseitig
 * auslösen, brauchen keine Absicht und keinen Fehler im Code — es genügt, dass
 * jemand sie unabhängig voneinander sinnvoll findet.
 *
 * Dagegen stehen fünf Grenzen, und jede fängt einen anderen Fall:
 *
 * | Grenze | fängt |
 * |---|---|
 * | Wiedereintritt | zwei Regeln, die sich gegenseitig auslösen |
 * | Tiefe | eine lange Kette, bei der jede Regel nur einmal vorkommt |
 * | Aktionen je Kaskade | eine Regel, die auf vielen Objekten gleichzeitig greift |
 * | Berührungen je Objekt | mehrere Regeln, die dasselbe Objekt im Kreis ändern |
 * | Wanduhr | alles, was die anderen vier nicht rechtzeitig merken |
 *
 * Diese Datei ist reiner Zustand: kein I/O, keine Uhr. `now` kommt von aussen,
 * damit sich die Zeitgrenze prüfen lässt.
 */

export interface CascadeState {
  /** Klammert alles, was aus **einer** ursprünglichen Änderung entstanden ist. */
  cascadeId: string
  /** Wie viele Regeln übereinander bereits ausgelöst haben. Die erste ist 0. */
  depth: number
  actionsUsed: number
  /**
   * Die Regeln, die in dieser Kaskade schon gelaufen sind.
   *
   * Eine Kette und keine Menge: die Reihenfolge steht später im Protokoll und
   * beantwortet die Frage „wie kam es dazu?".
   */
  ruleChain: readonly string[]
  /** Wie oft jedes Objekt in dieser Kaskade angefasst wurde. */
  objectTouches: Readonly<Record<string, number>>
  startedAt: Date
}

export type CascadeDenial =
  | { code: 'REENTRY'; ruleId: string; message: string }
  | { code: 'DEPTH'; message: string }
  | { code: 'ACTIONS'; message: string }
  | { code: 'OBJECT_TOUCHES'; entityType: string; entityId: string; message: string }
  | { code: 'WALLCLOCK'; message: string }

export function startCascade(cascadeId: string, startedAt: Date): CascadeState {
  return {
    cascadeId,
    depth: 0,
    actionsUsed: 0,
    ruleChain: [],
    objectTouches: {},
    startedAt,
  }
}

function objectKey(entityType: string, entityId: string): string {
  return `${entityType}:${entityId}`
}

/**
 * Darf diese Regel in dieser Kaskade noch laufen?
 *
 * `null` heisst ja. Alles andere ist der Grund, der ins Protokoll gehört —
 * eine abgebrochene Kaskade muss erklärbar sein, sonst sucht man den fehlenden
 * Folgetermin im falschen Teil des Systems.
 */
export function canEnterRule(
  state: CascadeState,
  ruleId: string,
  now: Date,
  limits: AutomationLimits = DEFAULT_AUTOMATION_LIMITS,
): CascadeDenial | null {
  const abgelaufen = checkWallclock(state, now, limits)
  if (abgelaufen) return abgelaufen

  // Der Wiedereintritt zuerst: er ist der einzige Fall, bei dem sicher ein
  // Kreis vorliegt und nicht bloss eine lange Kette.
  if (state.ruleChain.includes(ruleId)) {
    return {
      code: 'REENTRY',
      ruleId,
      message: 'Diese Regel hat in derselben Kette schon ausgelöst — hier liegt ein Kreis vor.',
    }
  }
  if (state.depth >= limits.maxCascadeDepth) {
    return {
      code: 'DEPTH',
      message: `Mehr als ${limits.maxCascadeDepth} Regeln übereinander werden nicht ausgeführt.`,
    }
  }
  return null
}

/** Darf noch eine Aktion an diesem Objekt ausgeführt werden? */
export function canTouchObject(
  state: CascadeState,
  entityType: string,
  entityId: string,
  now: Date,
  limits: AutomationLimits = DEFAULT_AUTOMATION_LIMITS,
): CascadeDenial | null {
  const abgelaufen = checkWallclock(state, now, limits)
  if (abgelaufen) return abgelaufen

  if (state.actionsUsed >= limits.maxActionsPerCascade) {
    return {
      code: 'ACTIONS',
      message: `Mehr als ${limits.maxActionsPerCascade} Aktionen je Auslösung werden nicht ausgeführt.`,
    }
  }
  const touches = state.objectTouches[objectKey(entityType, entityId)] ?? 0
  if (touches >= limits.maxObjectTouches) {
    return {
      code: 'OBJECT_TOUCHES',
      entityType,
      entityId,
      message: `Dasselbe Objekt wird höchstens ${limits.maxObjectTouches} Mal je Auslösung verändert.`,
    }
  }
  return null
}

function checkWallclock(
  state: CascadeState,
  now: Date,
  limits: AutomationLimits,
): CascadeDenial | null {
  if (now.getTime() - state.startedAt.getTime() < limits.cascadeWallclockMs) return null
  return {
    code: 'WALLCLOCK',
    message: `Die Auslösung läuft länger als ${Math.round(limits.cascadeWallclockMs / 1000)} Sekunden und wird abgebrochen.`,
  }
}

/** Schreibt die Regel in die Kette — nach einem erlaubten `canEnterRule`. */
export function enterRule(state: CascadeState, ruleId: string): CascadeState {
  return { ...state, depth: state.depth + 1, ruleChain: [...state.ruleChain, ruleId] }
}

/** Zählt eine ausgeführte Aktion mit. */
export function recordAction(
  state: CascadeState,
  entityType: string,
  entityId: string,
): CascadeState {
  const key = objectKey(entityType, entityId)
  return {
    ...state,
    actionsUsed: state.actionsUsed + 1,
    objectTouches: { ...state.objectTouches, [key]: (state.objectTouches[key] ?? 0) + 1 },
  }
}

/**
 * Die Drosselung je Regel und Objekt.
 *
 * Sie steht **ausserhalb** der Kaskade: sie fängt nicht den Kreis innerhalb
 * einer Auslösung, sondern die Regel, die über Stunden hinweg immer wieder auf
 * dasselbe Objekt feuert — etwa weil ein zeitbasierter Auslöser jede Minute
 * dieselbe Bedingung wahr findet.
 *
 * `runsInLastHour` liefert der Aufrufer aus dem Protokoll; hier wird nur
 * entschieden.
 */
export function isThrottled(
  runsInLastHour: number,
  limits: AutomationLimits = DEFAULT_AUTOMATION_LIMITS,
): boolean {
  return runsInLastHour >= limits.maxRunsPerRulePerObjectPerHour
}

// ── Über die Jobgrenze ───────────────────────────────────────────────────────

/**
 * Der Kaskadenzustand in serialisierbarer Form.
 *
 * Er wandert mit jeder Outbox-Zeile durch die Datenbank: ein Hintergrundjob
 * hat keinen Aufrufstapel, der ihm sagen könnte, wie tief er schon steckt.
 */
export interface CascadeSnapshot {
  cascadeId: string
  depth: number
  actionsUsed: number
  ruleChain: readonly string[]
  objectTouches: Readonly<Record<string, number>>
  startedAtIso: string
}

export function toCascadeSnapshot(state: CascadeState): CascadeSnapshot {
  return {
    cascadeId: state.cascadeId,
    depth: state.depth,
    actionsUsed: state.actionsUsed,
    ruleChain: [...state.ruleChain],
    objectTouches: { ...state.objectTouches },
    startedAtIso: state.startedAt.toISOString(),
  }
}

export function fromCascadeSnapshot(snap: CascadeSnapshot): CascadeState {
  return {
    cascadeId: snap.cascadeId,
    depth: snap.depth,
    actionsUsed: snap.actionsUsed,
    ruleChain: [...snap.ruleChain],
    objectTouches: { ...snap.objectTouches },
    startedAt: new Date(snap.startedAtIso),
  }
}

/**
 * Der Zustand für eine Änderung, die eine Regel **selbst** erzeugt hat.
 *
 * Die Tiefe wächst nur hier — also nur, wenn eine Regel tatsächlich eine neue
 * Änderung auslöst. Nicht, wenn mehrere Regeln dieselbe Änderung sehen:
 * **Geschwister sind keine Verschachtelung.** Vier unabhängige Regeln auf
 * dasselbe Abhaken müssen alle vier laufen dürfen, und keine davon ist
 * „tiefer" als die andere.
 */
export function descendForChild(state: CascadeState, ruleId: string): CascadeSnapshot {
  return toCascadeSnapshot({
    ...state,
    depth: state.depth + 1,
    ruleChain: state.ruleChain.includes(ruleId) ? state.ruleChain : [...state.ruleChain, ruleId],
  })
}
