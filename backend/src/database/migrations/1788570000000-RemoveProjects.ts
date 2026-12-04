import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Projekte entfallen — der Mandant (Arbeitsbereich) ist die einzige Ordnung.
 *
 * Ein Mandant ist ein getrennter Datenbereich; darin ordnen Tags. Was am
 * Projekt hing, fällt weg oder wandert an den Mandanten:
 *
 * - **Status:** bisher ein Status-Set je Projekt, jetzt gilt das Standard-Set
 *   des Mandanten für alle Aufgaben. Aufgaben in einem anderen Set werden über
 *   die Kategorie abgebildet (erster Status derselben Kategorie), danach
 *   verschwinden die übrigen Sets.
 * - **Freigaben** (`project_shares`) entfallen ganz — Teilen gibt es vorerst
 *   nicht.
 * - **Kapazität:** die Projektbudgets entfallen, die Arbeitszeit des Mandanten
 *   bleibt. Damit fällt auch die Spalte `scope` weg.
 * - **Regeln** mit Geltungsbereich „Projekt" werden gelöscht. Sie zu globalen
 *   Regeln zu machen, hiesse, sie still auf alles loszulassen. Ihre Läufe
 *   bleiben lesbar (der Name ist kopiert).
 * - Die Projektspalte verschwindet aus Aufgaben, Terminen, Serien, Vorlagen,
 *   Regeln, Läufen, Outbox und Vorschlägen. Ihre Fremdschlüssel, Indizes und
 *   Prüfbedingungen gehen mit der Spalte.
 *
 * **Nicht umkehrbar.** Welche Aufgabe in welchem Projekt lag, ist danach
 * nicht mehr bekannt; ein `down` könnte nur ein erfundenes Projekt anlegen.
 */
export class RemoveProjects1788570000000 implements MigrationInterface {
  name = 'RemoveProjects1788570000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── Status: alles auf das Standard-Set des Mandanten ─────────────────────
    await queryRunner.query(`
      UPDATE tasks t
         SET status_id = (
               SELECT s2.id
                 FROM status_sets d
                 JOIN statuses s2 ON s2.status_set_id = d.id
                WHERE d.workspace_id = t.workspace_id AND d.is_default AND d.deleted_at IS NULL
                ORDER BY (s2.category = cur.category) DESC, (s2.category = 'OPEN') DESC,
                         s2.sort_order
                LIMIT 1)
        FROM statuses cur
        JOIN status_sets cs ON cs.id = cur.status_set_id
       WHERE cur.id = t.status_id
         AND NOT (cs.is_default AND cs.deleted_at IS NULL)
    `)
    // Zuerst die Projekte, die noch auf die übrigen Sets zeigen.
    await queryRunner.query(`DROP TABLE project_shares`)
    await queryRunner.query(`ALTER TABLE tasks DROP COLUMN project_id`)
    await queryRunner.query(`ALTER TABLE events DROP COLUMN project_id`)
    await queryRunner.query(`ALTER TABLE recurrence_series DROP COLUMN project_id`)
    await queryRunner.query(`ALTER TABLE templates DROP COLUMN project_id`)
    await queryRunner.query(`ALTER TABLE automation_runs DROP COLUMN project_id`)
    await queryRunner.query(`ALTER TABLE automation_outbox DROP COLUMN project_id`)
    await queryRunner.query(`ALTER TABLE pending_confirmations DROP COLUMN project_id`)

    // ── Regeln: Projektregeln weg, Geltungsbereich ohne „Projekt" ────────────
    await queryRunner.query(`DELETE FROM automation_rules WHERE scope = 'PROJECT'`)
    await queryRunner.query(`ALTER TABLE automation_rules DROP COLUMN project_id`)
    await queryRunner.query(
      `ALTER TABLE automation_rules DROP CONSTRAINT IF EXISTS ck_automation_rules_scope`,
    )
    await queryRunner.query(`
      ALTER TABLE automation_rules ADD CONSTRAINT ck_automation_rules_scope
        CHECK (scope IN ('GLOBAL', 'OBJECT'))
    `)

    // ── Kapazität: nur noch die Arbeitszeit des Mandanten ────────────────────
    await queryRunner.query(`DELETE FROM capacity_profiles WHERE scope = 'PROJECT'`)
    await queryRunner.query(`ALTER TABLE capacity_profiles DROP COLUMN project_id`)
    await queryRunner.query(`ALTER TABLE capacity_profiles DROP COLUMN scope`)
    await queryRunner.query(`
      ALTER TABLE capacity_profiles ADD CONSTRAINT ux_capacity_profiles_valid_from
        UNIQUE (workspace_id, valid_from)
    `)

    // ── Projekte selbst ──────────────────────────────────────────────────────
    await queryRunner.query(`DROP TABLE projects`)
    await queryRunner.query(`DROP FUNCTION IF EXISTS trg_projects_protect_default()`)

    // Die übrigen Status-Sets sind jetzt unbenutzt.
    await queryRunner.query(`
      DELETE FROM statuses
       WHERE status_set_id IN (SELECT id FROM status_sets
                                WHERE NOT (is_default AND deleted_at IS NULL))
    `)
    await queryRunner.query(`DELETE FROM status_sets WHERE NOT (is_default AND deleted_at IS NULL)`)

    // ── Verlauf: keine Projekteinträge mehr ──────────────────────────────────
    await queryRunner.query(`DELETE FROM activity_log WHERE entity_type = 'PROJECT'`)
    await queryRunner.query(`ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_entity_type`)
    await queryRunner.query(`
      ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_entity_type
        CHECK (entity_type IN ('TASK', 'EVENT', 'COMMENT', 'EVENT_SERIES', 'AUTOMATION_RULE',
                               'TEMPLATE'))
    `)
  }

  public async down(): Promise<void> {
    throw new Error(
      'RemoveProjects lässt sich nicht zurücknehmen: welche Aufgabe in welchem Projekt lag, ' +
        'ist nicht mehr bekannt.',
    )
  }
}
