import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common'
import {
  addDuration,
  type CreatedInvitationDto,
  type CreateInvitationRequest,
  type CurrentUser,
  type InvitationDto,
  type LoginRequest,
  type RedeemInvitationRequest,
  type SetupRequest,
  DEFAULT_WORKSPACE_NAME,
} from '@planner/shared'
import * as argon2 from 'argon2'
import { randomBytes } from 'node:crypto'
import { DataSource, IsNull } from 'typeorm'
import { CONFIG, type AppConfig } from '../config/env'
import { User } from '../users/user.entity'
import { WorkspaceMember } from '../users/workspace-member.entity'
import { Workspace } from '../workspaces/workspace.entity'
import { WorkspaceBootstrapService } from '../workspaces/workspace-bootstrap.service'
import { Invitation } from './invitation.entity'
import { TokenService } from './token.service'

/**
 * Argon2id mit bewusst gesetzten Parametern.
 *
 * 64 MiB und drei Durchläufe sind die aktuelle OWASP-Empfehlung. Die Werte
 * stehen im Hash-String, ein späteres Anheben ist deshalb möglich, ohne
 * bestehende Anmeldungen zu brechen.
 */
const ARGON2_OPTIONS: argon2.HashOptions = {
  type: argon2.argon2id,
  memoryCost: 65_536,
  timeCost: 3,
  parallelism: 4,
}

/**
 * Dummy-Hash für die Anmeldung unbekannter Adressen.
 *
 * Ohne ihn wäre eine unbekannte Adresse messbar schneller als ein falsches
 * Passwort — damit liesse sich auslesen, welche Konten existieren.
 */
const DUMMY_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$c2FsdHNhbHRzYWx0c2E$3S8Zj0hkY0Ff0d6xJmR8pQvJ0J8G0h3d0mNQ8vX0zZo'

export interface AuthSession {
  user: CurrentUser
  accessToken: string
  refreshToken: string
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name)

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly dataSource: DataSource,
    private readonly tokens: TokenService,
    private readonly bootstrap: WorkspaceBootstrapService,
  ) {}

  // ── Ersteinrichtung ────────────────────────────────────────────────────────

  /** Wird vom Frontend beim Start abgefragt, um den Assistenten zu zeigen. */
  async needsSetup(): Promise<boolean> {
    return (await this.dataSource.getRepository(User).count()) === 0
  }

  /**
   * Legt den ersten Benutzer samt Workspace an.
   *
   * Danach ist die Registrierung geschlossen: weitere Konten entstehen
   * ausschliesslich über eine Einladung. Der Endpunkt antwortet ab dem
   * zweiten Aufruf mit 403, damit ein öffentlich erreichbarer Server nicht
   * von Fremden übernommen werden kann.
   */
  async setup(request: SetupRequest, userAgent?: string | null): Promise<AuthSession> {
    if (!(await this.needsSetup())) {
      throw new ForbiddenException(
        'Die Anwendung ist bereits eingerichtet. Ein Konto entsteht nur über eine Einladung.',
      )
    }

    const { user, workspaceId } = await this.createUserWithWorkspace(request)
    this.logger.log(`Ersteinrichtung abgeschlossen für ${user.email}`)
    return this.startSession(user, workspaceId, userAgent)
  }

  // ── Anmeldung ──────────────────────────────────────────────────────────────

  async login(request: LoginRequest, userAgent?: string | null): Promise<AuthSession> {
    const user = await this.dataSource
      .getRepository(User)
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('u.email = :email', { email: request.email })
      .andWhere('u.deleted_at IS NULL')
      .getOne()

    // Immer verifizieren — auch ohne Treffer gegen den Dummy-Hash, damit die
    // Antwortzeit nichts über die Existenz des Kontos verrät.
    const valid = await this.verifyPassword(user?.passwordHash ?? DUMMY_HASH, request.password)

    if (!user || !valid || !user.isActive) {
      // Eine einzige, generische Meldung: keine Unterscheidung zwischen
      // unbekannter Adresse, falschem Passwort und gesperrtem Konto.
      throw new UnauthorizedException('E-Mail-Adresse oder Passwort ist falsch.')
    }

    const workspaceId = await this.primaryWorkspaceId(user.id)
    await this.dataSource.getRepository(User).update({ id: user.id }, { lastLoginAt: new Date() })

    return this.startSession(user, workspaceId, userAgent)
  }

  async refresh(rawRefreshToken: string, userAgent?: string | null): Promise<AuthSession> {
    const rotated = await this.tokens.rotate(rawRefreshToken, userAgent)

    const user = await this.dataSource.getRepository(User).findOne({
      where: { id: rotated.userId, deletedAt: IsNull() },
    })
    if (!user || !user.isActive) throw new UnauthorizedException('Sitzung ungültig.')

    const workspaceId = await this.primaryWorkspaceId(user.id)
    return {
      user: this.toCurrentUser(user, workspaceId),
      accessToken: this.tokens.signAccessToken({ sub: user.id, wsid: workspaceId }),
      refreshToken: rotated.token,
    }
  }

  async logout(rawRefreshToken: string | undefined): Promise<void> {
    if (rawRefreshToken) await this.tokens.revokeByToken(rawRefreshToken)
  }

  async currentUser(userId: string, workspaceId: string): Promise<CurrentUser> {
    const user = await this.dataSource.getRepository(User).findOne({
      where: { id: userId, deletedAt: IsNull() },
    })
    if (!user) throw new UnauthorizedException('Sitzung ungültig.')
    return this.toCurrentUser(user, workspaceId)
  }

  // ── Einladungen ────────────────────────────────────────────────────────────

  /**
   * Erzeugt einen einmalig einlösbaren Link.
   *
   * Es steht kein SMTP-Zugang zur Verfügung, deshalb wird nichts versandt —
   * der Einladende kopiert den Link und gibt ihn selbst weiter. Der Klartext
   * ist nur in dieser Antwort enthalten; in der Datenbank liegt allein der HMAC.
   */
  async createInvitation(
    invitedByUserId: string,
    request: CreateInvitationRequest,
  ): Promise<CreatedInvitationDto> {
    if (request.email) {
      const existing = await this.dataSource
        .getRepository(User)
        .findOne({ where: { email: request.email, deletedAt: IsNull() } })
      if (existing) {
        throw new ConflictException('Für diese Adresse gibt es bereits ein Konto.')
      }
    }

    const raw = randomBytes(32).toString('base64url')
    const repo = this.dataSource.getRepository(Invitation)
    const saved = await repo.save(
      repo.create({
        tokenHash: this.tokens.hashInvitationToken(raw),
        email: request.email ?? null,
        invitedByUserId,
        expiresAt: addDuration(new Date(), this.config.auth.invitationTtl),
      }),
    )

    return {
      ...this.toInvitationDto(saved),
      inviteUrl: `${this.config.publicBaseUrl}/einladung/${raw}`,
    }
  }

  async listInvitations(): Promise<InvitationDto[]> {
    const rows = await this.dataSource.getRepository(Invitation).find({
      order: { createdAt: 'DESC' },
      take: 100,
    })
    return rows.map((row) => this.toInvitationDto(row))
  }

  /**
   * Über den Query-Builder, nicht über `repository.update()`: dessen Kriterium
   * übersetzt `IsNull()` nicht und würde stillschweigend keine Zeile treffen.
   */
  async revokeInvitation(id: string): Promise<void> {
    await this.dataSource
      .getRepository(Invitation)
      .createQueryBuilder()
      .update(Invitation)
      .set({ revokedAt: new Date() })
      .where('id = :id', { id })
      .andWhere('redeemed_at IS NULL')
      .andWhere('revoked_at IS NULL')
      .execute()
  }

  /**
   * Löst eine Einladung ein und legt dabei das Konto an.
   *
   * Der eingeladene Benutzer bekommt einen **eigenen, getrennten** Mandanten
   * und sieht nichts vom Mandanten dessen, der eingeladen hat.
   */
  async redeemInvitation(
    request: RedeemInvitationRequest,
    userAgent?: string | null,
  ): Promise<AuthSession> {
    const invitationRepo = this.dataSource.getRepository(Invitation)
    const invitation = await invitationRepo.findOne({
      where: { tokenHash: this.tokens.hashInvitationToken(request.token) },
    })

    if (
      !invitation ||
      invitation.redeemedAt !== null ||
      invitation.revokedAt !== null ||
      invitation.expiresAt.getTime() <= Date.now()
    ) {
      throw new ForbiddenException('Diese Einladung ist ungültig, abgelaufen oder bereits benutzt.')
    }

    const { user, workspaceId } = await this.createUserWithWorkspace(request)
    await invitationRepo.update(
      { id: invitation.id },
      { redeemedAt: new Date(), redeemedByUserId: user.id },
    )

    return this.startSession(user, workspaceId, userAgent)
  }

  // ── Intern ─────────────────────────────────────────────────────────────────

  private async createUserWithWorkspace(
    request: SetupRequest | RedeemInvitationRequest,
  ): Promise<{ user: User; workspaceId: string }> {
    const passwordHash = await argon2.hash(request.password, ARGON2_OPTIONS)

    return this.dataSource.transaction(async (manager) => {
      const existing = await manager
        .getRepository(User)
        .findOne({ where: { email: request.email, deletedAt: IsNull() } })
      if (existing) throw new ConflictException('Für diese Adresse gibt es bereits ein Konto.')

      const userRepo = manager.getRepository(User)
      const user = await userRepo.save(
        userRepo.create({
          email: request.email,
          passwordHash,
          displayName: request.displayName,
        }),
      )

      const workspaceRepo = manager.getRepository(Workspace)
      const workspace = await workspaceRepo.save(
        workspaceRepo.create({
          // Der erste Mandant heisst „Privat" — umbenennbar in den Einstellungen.
          name: DEFAULT_WORKSPACE_NAME,
          ownerUserId: user.id,
        }),
      )

      const memberRepo = manager.getRepository(WorkspaceMember)
      await memberRepo.insert(
        memberRepo.create({ workspaceId: workspace.id, userId: user.id, role: 'OWNER' }),
      )

      // Das Status-Set in derselben Transaktion: ein halb eingerichteter
      // Mandant waere unbenutzbar, weil jede Aufgabe einen Status braucht.
      await this.bootstrap.seed(manager, {
        workspaceId: workspace.id,
        ownerUserId: user.id,
      })

      return { user, workspaceId: workspace.id }
    })
  }

  private async startSession(
    user: User,
    workspaceId: string,
    userAgent?: string | null,
  ): Promise<AuthSession> {
    const refresh = await this.tokens.issueRefreshToken({ userId: user.id, userAgent })
    return {
      user: this.toCurrentUser(user, workspaceId),
      accessToken: this.tokens.signAccessToken({ sub: user.id, wsid: workspaceId }),
      refreshToken: refresh.token,
    }
  }

  private async verifyPassword(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password)
    } catch {
      // Ein unlesbarer Hash ist ein Datenfehler, kein gültiges Passwort.
      return false
    }
  }

  private async primaryWorkspaceId(userId: string): Promise<string> {
    const member = await this.dataSource
      .getRepository(WorkspaceMember)
      .findOne({ where: { userId }, order: { createdAt: 'ASC' } })
    if (!member) {
      throw new UnauthorizedException('Zu diesem Konto gehört kein Arbeitsbereich.')
    }
    return member.workspaceId
  }

  private toCurrentUser(user: User, workspaceId: string): CurrentUser {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      workspaceId,
      createdAt: user.createdAt.toISOString(),
    }
  }

  private toInvitationDto(row: Invitation): InvitationDto {
    return {
      id: row.id,
      email: row.email,
      expiresAt: row.expiresAt.toISOString(),
      redeemedAt: row.redeemedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    }
  }
}
