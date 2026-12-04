import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import type { WorkspaceRole } from '@planner/shared'
import { DataSource, type EntityManager, type SelectQueryBuilder } from 'typeorm'
import type { AuthContext } from '../auth/auth-context'

/**
 * Der Sichtbarkeitsbereich eines Benutzers: **genau ein Mandant**.
 *
 * Ein Mandant (im Code `workspace`) ist ein getrennter Datenbereich. Alles,
 * was jemand liest oder schreibt, gehört dem Mandanten, in dem die Sitzung
 * arbeitet (`ctx.workspaceId`) — ein `workspace_id = :mandant`-Filter genügt,
 * es gibt keine Freigaben über Mandantengrenzen hinweg.
 *
 * Vorbereitet für mehrere Mitglieder: die Rolle kommt live aus
 * `workspace_members`. Eine Person, die nur lesen darf (`VIEWER`), scheitert
 * beim Schreiben mit 403; heute gibt es nur Eigentümer.
 */
export class Scope {
  constructor(
    readonly userId: string,
    readonly workspaceId: string,
    readonly role: WorkspaceRole,
  ) {}

  /**
   * Schränkt eine Abfrage auf den eigenen Mandanten ein.
   *
   * Jede Abfrage auf Fachdaten MUSS hier durch. Die Alternative wäre, sich in
   * jedem Service daran zu erinnern — und genau das geht früher oder später
   * an einer Stelle schief.
   */
  apply<T extends object>(qb: SelectQueryBuilder<T>, alias: string): SelectQueryBuilder<T> {
    return qb.andWhere(`${alias}.workspace_id = :scopeWorkspaceId`, {
      scopeWorkspaceId: this.workspaceId,
    })
  }

  /**
   * Gehört ein Objekt zu meinem Mandanten? Sonst 404 — die blosse Existenz
   * eines Objekts in einem fremden Mandanten geht niemanden etwas an.
   */
  assertCanRead(ownerWorkspaceId: string): void {
    if (ownerWorkspaceId !== this.workspaceId) {
      throw new NotFoundException('Diesen Eintrag gibt es nicht.')
    }
  }

  assertCanWrite(ownerWorkspaceId: string): void {
    this.assertCanRead(ownerWorkspaceId)
    if (!this.canWrite) {
      throw new ForbiddenException('In diesem Mandanten darfst du nur lesen.')
    }
  }

  /** Darf ich im eigenen Mandanten schreiben? */
  get canWrite(): boolean {
    return this.role !== 'VIEWER'
  }
}

@Injectable()
export class AccessScopeService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Baut den Sichtbarkeitsbereich für eine Anfrage.
   *
   * Die Mitgliedschaft wird live gelesen, nicht aus dem Token übernommen:
   * wer aus einem Mandanten entfernt wird, verliert den Zugang sofort und
   * nicht erst, wenn sein Token abläuft.
   */
  async forUser(
    ctx: AuthContext,
    db: Pick<EntityManager, 'query'> = this.dataSource,
  ): Promise<Scope> {
    // In einer offenen Transaktion über deren Verbindung: eine zweite aus dem
    // Pool anzufordern, während die erste gehalten wird, legt unter Last alle
    // Anfragen still, sobald der Pool leer ist.
    const rows = await db.query<Array<{ role: WorkspaceRole }>>(
      `SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
      [ctx.workspaceId, ctx.userId],
    )
    const role = rows[0]?.role
    if (!role) throw new NotFoundException('Diesen Mandanten gibt es nicht.')
    return new Scope(ctx.userId, ctx.workspaceId, role)
  }
}
