import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Orte statt Läden (`docs/entwurf-orte-reihenfolge-nachfragen.md`, Paket O1;
 * 5.1, 11).
 *
 * Keine Strukturänderung an `shops` ausser zwei neuen, freiwilligen Spalten:
 *
 * - `address` (vor Ort, bis 300 Zeichen) für «In Karten öffnen»;
 * - `website_url` (online, freiwillig auch vor Ort; `^https?://`, bis 2000
 *   Zeichen wie `procurement_item_shops.url`).
 *
 * Die Art gibt es schon (`kind`: `STORE` = vor Ort, `ONLINE` = online).
 * **Datenübernahme:** PrepMyMeal (auch «PrepMyMeal.ch», «Prep My Meal») wird
 * online; alle anderen Orte bleiben vor Ort. Kein Raten der Website aus
 * Artikel-Links. Ein Treffer, der Abholort einer offenen Sendung ist, bleibt
 * vor Ort. Die Zahlen (umgestellt, belassen, offene Gänge) stehen im Protokoll.
 *
 * `down` entfernt die Spalten; die Art bleibt, wie sie ist (die Übernahme
 * lässt sich nicht sicher von einer späteren Änderung von Hand trennen).
 */
export class Places1788640000000 implements MigrationInterface {
  name = 'Places1788640000000'

  /** Die Zahl der auf online gesetzten Orte des letzten Laufs (für Protokoll und Test). */
  report: { onlinePlaces: number; keptForShipments: number; openTrips: number } | null = null

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE shops ADD COLUMN address text`)
    await queryRunner.query(`ALTER TABLE shops ADD COLUMN website_url text`)
    await queryRunner.query(`
      ALTER TABLE shops ADD CONSTRAINT ck_shops_address
        CHECK (address IS NULL OR length(address) BETWEEN 1 AND 300)
    `)
    await queryRunner.query(`
      ALTER TABLE shops ADD CONSTRAINT ck_shops_website_url
        CHECK (website_url IS NULL OR (length(website_url) <= 2000 AND website_url ~* '^https?://'))
    `)

    /*
     * Ein Ort, der Abhol- oder Abgabeort einer offenen Sendung ist, bleibt vor
     * Ort (E11: online ist nie Abholort) — sonst hinge das Paket an einem
     * Online-Ort. Offene Gänge zu den umgestellten Orten bleiben Gänge (E3);
     * ihre Zahl steht im Protokoll, weil Online-Orte keine Ladenkarte haben.
     */
    const prepMyMeal = `regexp_replace(lower(s.name), '[^a-z]', '', 'g') LIKE 'prepmymeal%'
         AND s.deleted_at IS NULL AND s.kind <> 'ONLINE'`
    const openShipmentHere = `EXISTS (SELECT 1 FROM shipments sh
                    WHERE sh.pickup_shop_id = s.id AND sh.deleted_at IS NULL AND sh.done_at IS NULL)`
    const kept = await queryRunner.query(
      `SELECT count(*)::int AS n FROM shops s WHERE ${prepMyMeal} AND ${openShipmentHere}`,
    )
    const rows = await queryRunner.query(`
      UPDATE shops s SET kind = 'ONLINE'
       WHERE ${prepMyMeal} AND NOT ${openShipmentHere}
      RETURNING id
    `)
    // `query` liefert bei UPDATE … RETURNING `[rows, count]`.
    const updated = Array.isArray(rows) && Array.isArray(rows[0]) ? rows[0] : rows
    const ids = Array.isArray(updated) ? updated.map((row: { id: string }) => row.id) : []
    const trips = await queryRunner.query(
      `SELECT count(*)::int AS n FROM tasks t
        WHERE t.shop_id = ANY($1::uuid[]) AND t.deleted_at IS NULL AND t.completed_at IS NULL`,
      [ids],
    )
    this.report = {
      onlinePlaces: ids.length,
      keptForShipments: Number(kept[0]?.n ?? 0),
      openTrips: Number(trips[0]?.n ?? 0),
    }
    if (process.env.NODE_ENV !== 'test') {
      console.info(
        `Orte: ${this.report.onlinePlaces} Ort(e) als online markiert (PrepMyMeal); ` +
          `${this.report.keptForShipments} wegen offener Sendungen vor Ort belassen; ` +
          `${this.report.openTrips} offene Gänge zu den umgestellten Orten bleiben Gänge.`,
      )
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE shops DROP CONSTRAINT IF EXISTS ck_shops_website_url`)
    await queryRunner.query(`ALTER TABLE shops DROP CONSTRAINT IF EXISTS ck_shops_address`)
    await queryRunner.query(`ALTER TABLE shops DROP COLUMN IF EXISTS website_url`)
    await queryRunner.query(`ALTER TABLE shops DROP COLUMN IF EXISTS address`)
  }
}
