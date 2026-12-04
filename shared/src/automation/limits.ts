/**
 * Grenzwerte der Automatisierungs-Engine — die einzige Quelle dieser Zahlen.
 *
 * Sie dürfen nicht zusätzlich in Datenbankspalten oder verstreut im Code
 * stehen: dreifach gepflegte Grenzwerte driften garantiert auseinander.
 * Überschreibbar über Umgebungsvariablen, damit der Betrieb nachjustieren kann.
 */
export interface AutomationLimits {
  /** Maximale Verschachtelungstiefe ausgelöster Regeln. */
  maxCascadeDepth: number
  /** Maximale Anzahl Aktionen über eine gesamte Kaskade. */
  maxActionsPerCascade: number
  /** Wie oft ein einzelnes Objekt innerhalb einer Kaskade verändert werden darf. */
  maxObjectTouches: number
  /** Drosselung je Regel und Objekt pro Stunde. */
  maxRunsPerRulePerObjectPerHour: number
  /** Harte Zeitgrenze einer Kaskade. */
  cascadeWallclockMs: number
  /** Maximale Tiefe des Bedingungsbaums. */
  maxConditionTreeDepth: number
  /** Maximale Knotenzahl des Bedingungsbaums. */
  maxConditionTreeNodes: number
  /** Wie weit zurück verpasste zeitbasierte Auslöser nachgeholt werden. */
  missedTriggerCatchUpHours: number
}

export const DEFAULT_AUTOMATION_LIMITS: AutomationLimits = {
  maxCascadeDepth: 3,
  maxActionsPerCascade: 200,
  maxObjectTouches: 3,
  maxRunsPerRulePerObjectPerHour: 10,
  cascadeWallclockMs: 30_000,
  maxConditionTreeDepth: 4,
  maxConditionTreeNodes: 32,
  missedTriggerCatchUpHours: 24,
}

const ENV_KEYS: Record<keyof AutomationLimits, string> = {
  maxCascadeDepth: 'RULE_MAX_CASCADE_DEPTH',
  maxActionsPerCascade: 'RULE_MAX_ACTIONS_PER_CASCADE',
  maxObjectTouches: 'RULE_MAX_OBJECT_TOUCHES',
  maxRunsPerRulePerObjectPerHour: 'RULE_MAX_RUNS_PER_RULE_PER_OBJECT_PER_HOUR',
  cascadeWallclockMs: 'RULE_CASCADE_WALLCLOCK_MS',
  maxConditionTreeDepth: 'RULE_MAX_CONDITION_TREE_DEPTH',
  maxConditionTreeNodes: 'RULE_MAX_CONDITION_TREE_NODES',
  missedTriggerCatchUpHours: 'RULE_MISSED_TRIGGER_CATCH_UP_HOURS',
}

/**
 * Liest die Grenzwerte, überschrieben durch Umgebungsvariablen.
 * Ungültige oder nicht positive Werte werden ignoriert (Vorgabewert gewinnt).
 */
export function resolveAutomationLimits(
  env: Record<string, string | undefined> = {},
): AutomationLimits {
  const result = { ...DEFAULT_AUTOMATION_LIMITS }
  for (const key of Object.keys(ENV_KEYS) as Array<keyof AutomationLimits>) {
    const raw = env[ENV_KEYS[key]]
    if (raw === undefined) continue
    const parsed = Number(raw)
    if (Number.isFinite(parsed) && Number.isInteger(parsed) && parsed > 0) {
      result[key] = parsed
    }
  }
  return result
}
