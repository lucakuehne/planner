import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Mögliche Orte einer Aufgabe (`docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * Paket O2; 5.2, 11).
 *
 * Neue Tabelle `task_places` (Aufgabe × Ort), mandantensicher über
 * zusammengesetzte Fremdschlüssel, beide `ON DELETE CASCADE`: endgültiges
 * Löschen der Aufgabe oder des Orts nimmt die Verknüpfung mit. Ein Ort im
 * Papierkorb bleibt verknüpft (E12). Höchstens 10 Orte je Aufgabe prüft der
 * Dienst.
 *
 * **Keine Datenübernahme:** `tasks.shop_id` bleibt der Gang-Ort (E3);
 * bestehende Aufgaben mit Laden bleiben Gänge und lassen sich im Formular mit
 * «Kein Gang mehr» lösen. Die Tabelle beginnt leer.
 */
export class TaskPlaces1788650000000 implements MigrationInterface {
  name = 'TaskPlaces1788650000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE task_places (
        task_id      uuid NOT NULL,
        shop_id      uuid NOT NULL,
        workspace_id uuid NOT NULL,
        created_at   timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT pk_task_places PRIMARY KEY (task_id, shop_id),
        CONSTRAINT fk_task_places_task_id_workspace_id
          FOREIGN KEY (task_id, workspace_id) REFERENCES tasks (id, workspace_id) ON DELETE CASCADE,
        CONSTRAINT fk_task_places_shop_id_workspace_id
          FOREIGN KEY (shop_id, workspace_id) REFERENCES shops (id, workspace_id) ON DELETE CASCADE,
        CONSTRAINT fk_task_places_workspace_id
          FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE
      )
    `)
    await queryRunner.query(
      `CREATE INDEX ix_task_places_shop ON task_places (workspace_id, shop_id)`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS task_places`)
  }
}
