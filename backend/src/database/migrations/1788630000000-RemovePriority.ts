import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Priorität weg, eigene Reihenfolge (`docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * Paket R1a; 5.5, 8, 11).
 *
 * 1. **Sicherungen** (bis zum Aufräumpaket A1):
 *    - `_backup_task_order`: alter `sort_order` und `priority` jeder Aufgabe.
 *    - `_backup_priority_payloads`: der alte jsonb-Wert jeder angefassten
 *      Vorlage, jedes Serienprototyps, jeder Aktion und jeder Regel
 *      (Bedingung, Auslöser, Schalter, Fehlertext).
 * 2. **Einmalige Neuverteilung** der obersten Ebene je Mandant: offene
 *    Aufgaben zuerst, nach Priorität (dringend, hoch, mittel, niedrig, keine),
 *    dann Frist (leer zuletzt), dann Erstellung; erledigte und abgebrochene
 *    dahinter in ihrer bisherigen Reihenfolge, Aufgaben im Papierkorb ganz
 *    hinten. Abstände 1000. Unteraufgaben behalten ihre Reihenfolge. Rohes
 *    SQL: kein `updated_at`, kein Verlauf, keine Regel-Signale.
 * 3. **Vorlagen und Serienprototypen:** Schlüssel `priority` entfernen.
 * 4. **Regeln:** `priority` aus den Feldern von `UPDATE_FIELDS` und
 *    `CREATE_TASK`; leere `UPDATE_FIELDS`-Aktionen löschen (Positionen
 *    rücken nach). Ausgeschaltet mit Hinweis in `last_error` werden Regeln
 *    ohne Aktion, mit Bedingung auf `priority` (auch verschachtelt) und mit
 *    Auslöser «Feld ändert sich» auf `priority`.
 *
 * Die Spalte `tasks.priority` bleibt (E5); nichts schreibt mehr etwas
 * anderes als die Vorgabe `NONE`. Die Zahlen je Fall stehen im Protokoll.
 *
 * `down` stellt aus den Sicherungen wieder her und entfernt sie.
 */
export class RemovePriority1788630000000 implements MigrationInterface {
  name = 'RemovePriority1788630000000'

  /** Der Text, den ausgeschaltete Regeln in `last_error` tragen. */
  static readonly RULE_NOTICE = 'Priorität gibt es nicht mehr; Regel bitte anpassen.'

  /** Die Zahlen des letzten Laufs (für Protokoll und Migrationstest). */
  report: RemovePriorityReport | null = null

  public async up(queryRunner: QueryRunner): Promise<void> {
    const report = await removePriority(queryRunner)
    this.report = report
    if (process.env.NODE_ENV !== 'test') {
      console.info(
        `Priorität entfernt: ${report.tasksReordered} Aufgaben neu geordnet, ` +
          `${report.templateItems} Vorlagen, ${report.seriesPrototypes} Serienprototypen, ` +
          `${report.actionsChanged} Aktionen angepasst, ${report.actionsDeleted} Aktionen gelöscht; ` +
          `ausgeschaltete Regeln: ${report.rulesWithoutActions} ohne Aktion, ` +
          `${report.rulesWithCondition} mit Bedingung, ${report.rulesWithTrigger} mit Auslöser.`,
      )
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE tasks t SET sort_order = b.sort_order, priority = b.priority
        FROM _backup_task_order b WHERE b.task_id = t.id
    `)
    await queryRunner.query(`
      UPDATE template_items t SET payload = b.value
        FROM _backup_priority_payloads b WHERE b.source = 'TEMPLATE_ITEM' AND b.id = t.id
    `)
    await queryRunner.query(`
      UPDATE recurrence_series s SET prototype = b.value
        FROM _backup_priority_payloads b WHERE b.source = 'SERIES_PROTOTYPE' AND b.id = s.id
    `)
    // Gelöschte Aktionen zurück, alle Aktionen betroffener Regeln auf den
    // alten Stand (Inhalt und Position); die Positionen kommen aus der Sicherung (vorher ein Ausweichwert, damit
    // `ux_automation_actions_rule_id_position` unterwegs nicht anschlägt).
    await queryRunner.query(`
      UPDATE automation_actions a SET position = a.position + 100000
        WHERE a.rule_id IN (SELECT (value->>'ruleId')::uuid FROM _backup_priority_payloads
                             WHERE source = 'ACTION')
    `)
    await queryRunner.query(`
      UPDATE automation_actions a SET config = b.value->'config',
             position = (b.value->>'position')::int
        FROM _backup_priority_payloads b WHERE b.source = 'ACTION' AND b.id = a.id
    `)
    await queryRunner.query(`
      INSERT INTO automation_actions (id, workspace_id, rule_id, position, action_type, config,
                                      template_id)
      SELECT b.id, b.workspace_id, (b.value->>'ruleId')::uuid, (b.value->>'position')::int,
             b.value->'config'->>'type', b.value->'config', (b.value->>'templateId')::uuid
        FROM _backup_priority_payloads b
       WHERE b.source = 'ACTION'
         AND NOT EXISTS (SELECT 1 FROM automation_actions a WHERE a.id = b.id)
         AND EXISTS (SELECT 1 FROM automation_rules r WHERE r.id = (b.value->>'ruleId')::uuid)
    `)
    await queryRunner.query(`
      UPDATE automation_rules r SET enabled = (b.value->>'enabled')::boolean,
             last_error = b.value->>'lastError'
        FROM _backup_priority_payloads b WHERE b.source = 'RULE' AND b.id = r.id
    `)
    await queryRunner.query(`DROP TABLE IF EXISTS _backup_priority_payloads`)
    await queryRunner.query(`DROP TABLE IF EXISTS _backup_task_order`)
  }
}

/** Was die Neuverteilung und das Aufräumen meldet (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 8 und 11). */
interface RemovePriorityReport {
  tasksReordered: number
  templateItems: number
  seriesPrototypes: number
  actionsChanged: number
  actionsDeleted: number
  rulesWithoutActions: number
  rulesWithCondition: number
  rulesWithTrigger: number
}

/**
 * Sichern, neu ordnen, aufräumen; liefert die Zahlen je Fall. Nicht
 * exportiert: TypeORM hält jeden Export einer Migrationsdatei für eine
 * Migration.
 */
async function removePriority(queryRunner: QueryRunner): Promise<RemovePriorityReport> {
  const count = async (sql: string, params: unknown[] = []): Promise<number> => {
    const rows = (await queryRunner.query(
      `WITH changed AS (${sql} RETURNING 1) SELECT count(*)::int AS n FROM changed`,
      params,
    )) as Array<{ n: number }>
    return Number(rows[0]?.n ?? 0)
  }

  // ── 1. Sicherungen ─────────────────────────────────────────────────────────
  await queryRunner.query(`
    CREATE TABLE _backup_task_order (
      task_id      uuid PRIMARY KEY,
      workspace_id uuid NOT NULL,
      sort_order   numeric(20,10) NOT NULL,
      priority     text NOT NULL
    )
  `)
  await queryRunner.query(`
    INSERT INTO _backup_task_order (task_id, workspace_id, sort_order, priority)
    SELECT id, workspace_id, sort_order, priority FROM tasks
  `)
  await queryRunner.query(`
    CREATE TABLE _backup_priority_payloads (
      source       text NOT NULL,
      id           uuid NOT NULL,
      workspace_id uuid NOT NULL,
      value        jsonb NOT NULL,
      PRIMARY KEY (source, id),
      CONSTRAINT ck_backup_priority_payloads_source
        CHECK (source IN ('TEMPLATE_ITEM', 'SERIES_PROTOTYPE', 'ACTION', 'RULE'))
    )
  `)

  // ── 2. Neuverteilung der obersten Ebene ────────────────────────────────────
  const tasksReordered = await count(`
    UPDATE tasks t SET sort_order = ranked.n * 1000
      FROM (
        SELECT t2.id,
               row_number() OVER (
                 PARTITION BY t2.workspace_id
                 ORDER BY (t2.deleted_at IS NOT NULL),
                          (s.category IN ('DONE', 'CANCELLED')),
                          CASE WHEN s.category IN ('DONE', 'CANCELLED') THEN 0
                               ELSE CASE t2.priority WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1
                                      WHEN 'MEDIUM' THEN 2 WHEN 'LOW' THEN 3 ELSE 4 END END,
                          CASE WHEN s.category IN ('DONE', 'CANCELLED') THEN NULL
                               ELSE t2.latest_end_at END NULLS LAST,
                          CASE WHEN s.category IN ('DONE', 'CANCELLED') THEN t2.sort_order
                               ELSE NULL END,
                          t2.created_at, t2.id
               ) AS n
          FROM tasks t2
          JOIN statuses s ON s.id = t2.status_id
         WHERE t2.parent_task_id IS NULL
      ) ranked
     WHERE ranked.id = t.id
  `)

  // ── 3. Vorlagen und Serienprototypen ───────────────────────────────────────
  await queryRunner.query(`
    INSERT INTO _backup_priority_payloads (source, id, workspace_id, value)
    SELECT 'TEMPLATE_ITEM', id, workspace_id, payload FROM template_items
     WHERE payload ? 'priority'
  `)
  const templateItems = await count(
    `UPDATE template_items SET payload = payload - 'priority' WHERE payload ? 'priority'`,
  )
  await queryRunner.query(`
    INSERT INTO _backup_priority_payloads (source, id, workspace_id, value)
    SELECT 'SERIES_PROTOTYPE', id, workspace_id, prototype FROM recurrence_series
     WHERE prototype ? 'priority'
  `)
  const seriesPrototypes = await count(
    `UPDATE recurrence_series SET prototype = prototype - 'priority' WHERE prototype ? 'priority'`,
  )

  // ── 4. Regeln ──────────────────────────────────────────────────────────────
  const conditionHit = `jsonb_path_exists(r.condition_tree, '$.** ? (@.field == "priority")')`
  const triggerHit = `(r.trigger_config->>'type' = 'FIELD_CHANGED'
       AND r.trigger_config->'fields' ? 'priority')`
  const actionHitOf = (a: string) => `(${a}.config->>'type' IN ('UPDATE_FIELDS', 'CREATE_TASK')
       AND jsonb_typeof(${a}.config->'fields') = 'object' AND ${a}.config->'fields' ? 'priority')`
  const actionHit = actionHitOf('a')

  await queryRunner.query(`
    INSERT INTO _backup_priority_payloads (source, id, workspace_id, value)
    SELECT 'ACTION', a.id, a.workspace_id,
           jsonb_build_object('ruleId', a.rule_id, 'position', a.position,
                              'templateId', a.template_id, 'config', a.config)
      FROM automation_actions a
     WHERE a.rule_id IN (SELECT a2.rule_id FROM automation_actions a2
                          WHERE ${actionHitOf('a2')})
  `)
  await queryRunner.query(`
    INSERT INTO _backup_priority_payloads (source, id, workspace_id, value)
    SELECT 'RULE', r.id, r.workspace_id,
           jsonb_build_object('enabled', r.enabled, 'lastError', r.last_error,
                              'conditionTree', r.condition_tree, 'triggerConfig', r.trigger_config)
      FROM automation_rules r
     WHERE ${conditionHit} OR ${triggerHit}
        OR EXISTS (SELECT 1 FROM automation_actions a WHERE a.rule_id = r.id AND ${actionHit})
  `)

  const actionsChanged = await count(`
    UPDATE automation_actions a
       SET config = jsonb_set(a.config, '{fields}', (a.config->'fields') - 'priority'),
           updated_at = now()
     WHERE ${actionHit}
  `)
  const actionsDeleted = await count(`
    DELETE FROM automation_actions a
     WHERE a.config->>'type' = 'UPDATE_FIELDS'
       AND a.config->'fields' = '{}'::jsonb
       AND EXISTS (SELECT 1 FROM _backup_priority_payloads b
                    WHERE b.source = 'ACTION' AND b.id = a.id
                      AND b.value->'config'->'fields' ? 'priority')
  `)
  // Positionen nachrücken (0, 1, 2 …) — nur bei Regeln, die eine Aktion verloren.
  // Zuerst aus dem Weg: `ux_automation_actions_rule_id_position` wird je Zeile
  // geprüft, und ein Nachrücken in einem Zug stiesse sonst auf sich selbst.
  await queryRunner.query(`
    UPDATE automation_actions SET position = position + 100000
     WHERE rule_id IN (SELECT (value->>'ruleId')::uuid FROM _backup_priority_payloads
                        WHERE source = 'ACTION')
  `)
  await queryRunner.query(`
    WITH numbered AS (
      SELECT id, row_number() OVER (PARTITION BY rule_id ORDER BY position, id) - 1 AS n
        FROM automation_actions
       WHERE rule_id IN (SELECT (value->>'ruleId')::uuid FROM _backup_priority_payloads
                          WHERE source = 'ACTION')
    )
    UPDATE automation_actions a SET position = numbered.n
      FROM numbered WHERE numbered.id = a.id
  `)

  const notice = [RemovePriority1788630000000.RULE_NOTICE]
  const rulesWithoutActions = await count(
    `UPDATE automation_rules r SET enabled = false, last_error = $1
      WHERE EXISTS (SELECT 1 FROM _backup_priority_payloads b
                     WHERE b.source = 'RULE' AND b.id = r.id)
        AND NOT EXISTS (SELECT 1 FROM automation_actions a WHERE a.rule_id = r.id)`,
    notice,
  )
  const rulesWithCondition = await count(
    `UPDATE automation_rules r SET enabled = false, last_error = $1 WHERE ${conditionHit}`,
    notice,
  )
  const rulesWithTrigger = await count(
    `UPDATE automation_rules r SET enabled = false, last_error = $1 WHERE ${triggerHit}`,
    notice,
  )

  return {
    tasksReordered,
    templateItems,
    seriesPrototypes,
    actionsChanged,
    actionsDeleted,
    rulesWithoutActions,
    rulesWithCondition,
    rulesWithTrigger,
  }
}
