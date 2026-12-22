import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Eigener Zustand «bestellt» für Besorgungen (Entscheid vom 22.12.2026,
 * `docs/spec-besorgen-sendungen.md`, Hinweis oben).
 *
 * «Bestellt bei …» ohne Sendung hakte die Artikel bisher als besorgt ab. Neu
 * hält `ordered_at` fest, seit wann ein Artikel bestellt ist, und
 * `ordered_shop_id`, wo. Wie «besorgt» ist das eine Tatsache, kein
 * abgelegter Zustand: `itemState` rechnet daraus `ORDERED`, solange nichts
 * Stärkeres gilt (besorgt, unterwegs, bereit, zurück) und die Bestellung seit
 * dem letzten «auf die Liste» besteht (`ordered_at >= listed_at`). So
 * erledigt ein Wieder-Auflisten eine alte Bestellung, ohne dass jeder Weg
 * dorthin die Spalten leeren muss.
 *
 * Der Fremdschlüssel ist mandantensicher zusammengesetzt mit
 * `ON DELETE SET NULL (ordered_shop_id)` (wie `shipments.shop_id`); er steht
 * nur hier, das Entity kennt die Spalte schlicht.
 *
 * Keine Datenübernahme: Was bisher über «Bestellt bei …» abgehakt wurde,
 * bleibt besorgt.
 */
export class OrderedItems1788690000000 implements MigrationInterface {
  name = 'OrderedItems1788690000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE procurement_items
        ADD COLUMN ordered_at timestamptz,
        ADD COLUMN ordered_shop_id uuid
    `)
    await queryRunner.query(`
      ALTER TABLE procurement_items ADD CONSTRAINT ck_procurement_items_ordered
        CHECK (ordered_shop_id IS NULL OR ordered_at IS NOT NULL)
    `)
    await queryRunner.query(`
      ALTER TABLE procurement_items ADD CONSTRAINT fk_procurement_items_ordered_shop_id_workspace_id
        FOREIGN KEY (ordered_shop_id, workspace_id) REFERENCES shops (id, workspace_id)
        ON DELETE SET NULL (ordered_shop_id)
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE procurement_items
        DROP CONSTRAINT IF EXISTS fk_procurement_items_ordered_shop_id_workspace_id
    `)
    await queryRunner.query(
      `ALTER TABLE procurement_items DROP CONSTRAINT IF EXISTS ck_procurement_items_ordered`,
    )
    await queryRunner.query(`
      ALTER TABLE procurement_items
        DROP COLUMN IF EXISTS ordered_shop_id,
        DROP COLUMN IF EXISTS ordered_at
    `)
  }
}
