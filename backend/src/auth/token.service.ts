import { Inject, Injectable, UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { addDuration, parseDurationSeconds } from '@planner/shared'
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { DataSource, IsNull, Not } from 'typeorm'
import { CONFIG, type AppConfig } from '../config/env'
import { RefreshToken } from './refresh-token.entity'

export interface AccessTokenPayload {
  /** Benutzer-Id. */
  sub: string
  /** Workspace-Id — erspart einen Datenbankzugriff pro Anfrage. */
  wsid: string
}

/** Ergebnis der Rotationspruefung. Traegt bewusst keine Ausnahme. */
type RotationVerdict =
  | { kind: 'rotated'; result: IssuedRefreshToken & { userId: string } }
  | { kind: 'reuse'; familyId: string }
  | { kind: 'expired' }
  | { kind: 'unknown' }

export interface IssuedRefreshToken {
  /** Klartext für das Cookie. Existiert nur hier, nie in der Datenbank. */
  token: string
  familyId: string
  expiresAt: Date
}

@Injectable()
export class TokenService {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly jwt: JwtService,
    private readonly dataSource: DataSource,
  ) {}

  // ── Zugriffstoken ──────────────────────────────────────────────────────────

  signAccessToken(payload: AccessTokenPayload): string {
    return this.jwt.sign(payload, {
      secret: this.config.auth.accessSecret,
      expiresIn: parseDurationSeconds(this.config.auth.accessTokenTtl),
    })
  }

  verifyAccessToken(token: string): AccessTokenPayload {
    try {
      const payload = this.jwt.verify<AccessTokenPayload>(token, {
        secret: this.config.auth.accessSecret,
      })
      if (!payload?.sub || !payload?.wsid) throw new Error('Unvollständige Nutzlast')
      return { sub: payload.sub, wsid: payload.wsid }
    } catch {
      throw new UnauthorizedException('Sitzung ungültig oder abgelaufen.')
    }
  }

  // ── Erneuerungstoken ───────────────────────────────────────────────────────

  /**
   * HMAC statt einfachem SHA-256.
   *
   * Erneuerungstoken sind zufällig und lang, ein Wörterbuchangriff auf den
   * Hash wäre also ohnehin aussichtslos. Der HMAC-Schlüssel sorgt aber dafür,
   * dass ein reiner Datenbankabfluss nicht genügt: ohne JWT_REFRESH_SECRET
   * lässt sich zu einem gestohlenen Hash kein gültiges Cookie herstellen.
   */
  private hash(rawToken: string): string {
    return createHmac('sha256', this.config.auth.refreshSecret).update(rawToken).digest('hex')
  }

  async issueRefreshToken(params: {
    userId: string
    familyId?: string
    userAgent?: string | null
  }): Promise<IssuedRefreshToken> {
    const raw = randomBytes(32).toString('base64url')
    const familyId = params.familyId ?? randomUUID()
    const expiresAt = addDuration(new Date(), this.config.auth.refreshTokenTtl)

    await this.dataSource.getRepository(RefreshToken).insert({
      userId: params.userId,
      tokenHash: this.hash(raw),
      familyId,
      expiresAt,
      userAgent: params.userAgent ?? null,
    })

    return { token: raw, familyId, expiresAt }
  }

  /**
   * Tauscht ein Erneuerungstoken gegen ein neues derselben Familie.
   *
   * Wird ein bereits verbrauchtes Token vorgelegt, ist es abgeflossen — dann
   * wird die **ganze Familie** entwertet, nicht nur dieses Glied. Das kostet
   * den ehrlichen Benutzer eine erneute Anmeldung und nimmt dem Angreifer die
   * gestohlene Sitzung.
   */
  async rotate(
    rawToken: string,
    userAgent?: string | null,
  ): Promise<IssuedRefreshToken & { userId: string }> {
    /**
     * Zweistufig, und das ist wesentlich:
     *
     * Die Entwertung der Familie darf NICHT in derselben Transaktion
     * passieren, aus der heraus die Ausnahme fliegt — die Ausnahme rollt die
     * Transaktion zurück und damit die Entwertung gleich mit. Das gestohlene
     * Token bliebe gültig, obwohl die Anwendung den Diebstahl erkannt hat.
     * Deshalb gibt die Transaktion nur ein Urteil zurück und wirft nichts.
     */
    const verdict = await this.dataSource.transaction(async (manager): Promise<RotationVerdict> => {
      const repo = manager.getRepository(RefreshToken)
      const record = await repo.findOne({ where: { tokenHash: this.hash(rawToken) } })

      if (!record) return { kind: 'unknown' }
      if (record.consumedAt !== null) return { kind: 'reuse', familyId: record.familyId }
      if (record.revokedAt !== null || record.expiresAt.getTime() <= Date.now()) {
        return { kind: 'expired' }
      }

      await repo.update({ id: record.id }, { consumedAt: new Date() })

      const raw = randomBytes(32).toString('base64url')
      const expiresAt = addDuration(new Date(), this.config.auth.refreshTokenTtl)
      await repo.insert({
        userId: record.userId,
        tokenHash: this.hash(raw),
        familyId: record.familyId,
        expiresAt,
        userAgent: userAgent ?? record.userAgent,
      })

      return {
        kind: 'rotated',
        result: { token: raw, familyId: record.familyId, expiresAt, userId: record.userId },
      }
    })

    switch (verdict.kind) {
      case 'rotated':
        return verdict.result

      case 'reuse':
        // Jetzt, nach dem Commit: die ganze Familie entwerten. Das kostet den
        // ehrlichen Benutzer eine erneute Anmeldung und nimmt dem Angreifer
        // die gestohlene Sitzung.
        await this.revokeFamily(verdict.familyId)
        throw new UnauthorizedException(
          'Die Sitzung wurde aus Sicherheitsgründen beendet. Bitte neu anmelden.',
        )

      case 'expired':
        throw new UnauthorizedException('Sitzung abgelaufen. Bitte neu anmelden.')

      case 'unknown':
        throw new UnauthorizedException('Sitzung ungültig.')
    }
  }

  /**
   * Setzt `revoked_at` auf allen noch gültigen Zeilen, die der Bedingung
   * entsprechen, und liefert die Anzahl.
   *
   * Bewusst über den Query-Builder: `repository.update()` übersetzt
   * Find-Operatoren wie `IsNull()` im Kriterium NICHT — es entsteht eine
   * Anweisung, die stillschweigend keine Zeile trifft. Die Entwertung würde
   * also scheinbar erfolgreich durchlaufen, ohne etwas zu tun.
   */
  private async revokeWhere(
    condition: string,
    parameters: Record<string, unknown>,
  ): Promise<number> {
    const result = await this.dataSource
      .getRepository(RefreshToken)
      .createQueryBuilder()
      .update(RefreshToken)
      .set({ revokedAt: new Date() })
      .where(condition, parameters)
      .andWhere('revoked_at IS NULL')
      .execute()
    return result.affected ?? 0
  }

  /** Entwertet alle noch gültigen Glieder einer Rotationsfamilie. */
  async revokeFamily(familyId: string): Promise<number> {
    return this.revokeWhere('family_id = :familyId', { familyId })
  }

  /** Beendet genau die vorgelegte Sitzung (Abmelden auf diesem Gerät). */
  async revokeByToken(rawToken: string): Promise<number> {
    return this.revokeWhere('token_hash = :tokenHash', { tokenHash: this.hash(rawToken) })
  }

  /** Beendet alle Sitzungen eines Benutzers (Passwortwechsel, Notfall). */
  async revokeAllForUser(userId: string): Promise<number> {
    return this.revokeWhere('user_id = :userId', { userId })
  }

  /** Entfernt abgelaufene und entwertete Token. Läuft als Hintergrundjob. */
  async purgeExpired(now: Date = new Date()): Promise<number> {
    const result = await this.dataSource
      .getRepository(RefreshToken)
      .createQueryBuilder()
      .delete()
      .where('expires_at <= :now', { now })
      .orWhere('revoked_at IS NOT NULL AND revoked_at <= :cutoff', {
        cutoff: new Date(now.getTime() - 7 * 86_400_000),
      })
      .execute()
    return result.affected ?? 0
  }

  /**
   * Vergleich in konstanter Zeit, für Einladungstoken.
   *
   * Bei Token-Vergleichen über einen Index ist die Zeitcharakteristik der
   * Datenbank ohnehin dominant; diese Hilfsfunktion deckt die Fälle ab, in
   * denen zwei Werte direkt verglichen werden.
   */
  static safeEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(a)
    const bufB = Buffer.from(b)
    if (bufA.length !== bufB.length) return false
    return timingSafeEqual(bufA, bufB)
  }

  /** Nur für Einladungen: derselbe HMAC, damit der Klartext nie gespeichert wird. */
  hashInvitationToken(rawToken: string): string {
    return this.hash(rawToken)
  }

  /** Zählt aktive Sitzungen — für die Geräteliste in den Einstellungen. */
  async countActiveSessions(userId: string): Promise<number> {
    return this.dataSource.getRepository(RefreshToken).count({
      where: { userId, revokedAt: IsNull(), consumedAt: IsNull(), expiresAt: Not(IsNull()) },
    })
  }
}
