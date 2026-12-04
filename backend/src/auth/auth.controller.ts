import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import {
  createdInvitationSchema,
  createInvitationRequestSchema,
  currentUserSchema,
  invitationSchema,
  loginRequestSchema,
  redeemInvitationRequestSchema,
  setupRequestSchema,
  setupStatusSchema,
  type CreatedInvitationDto,
  type CurrentUser,
  type InvitationDto,
  type SetupStatus,
} from '@planner/shared'
import type { Request, Response } from 'express'
import { ApiNoContent, ApiZodBody, ApiZodResponse } from '../common/api-zod'
import { createZodDto } from '../common/zod-dto'
import { CONFIG, type AppConfig } from '../config/env'
import { Auth, Public, type AuthContext } from './auth-context'
import { REFRESH_COOKIE, clearAuthCookies, setAuthCookies } from './auth-cookies'
import { AuthService, type AuthSession } from './auth.service'
import { LoginThrottle } from './login-throttle'

class SetupDto extends createZodDto(setupRequestSchema) {}
class LoginDto extends createZodDto(loginRequestSchema) {}
class CreateInvitationDto extends createZodDto(createInvitationRequestSchema) {}
class RedeemInvitationDto extends createZodDto(redeemInvitationRequestSchema) {}

@ApiTags('Anmeldung')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly auth: AuthService,
    private readonly throttle: LoginThrottle,
  ) {}

  @Public()
  @Get('setup-status')
  @ApiOperation({ summary: 'Ist die Anwendung noch nicht eingerichtet?' })
  @ApiZodResponse(setupStatusSchema)
  async setupStatus(): Promise<SetupStatus> {
    return { needsSetup: await this.auth.needsSetup() }
  }

  /**
   * Ersteinrichtung über die Oberfläche.
   *
   * Ab dem zweiten Aufruf antwortet der Endpunkt mit 403 — danach entstehen
   * Konten ausschliesslich über eine Einladung.
   */
  @Public()
  @Post('setup')
  @HttpCode(201)
  @ApiOperation({ summary: 'Ersten Benutzer samt Arbeitsbereich anlegen' })
  @ApiZodBody(SetupDto)
  @ApiZodResponse(currentUserSchema, { status: 201 })
  async setup(
    @Body() body: SetupDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CurrentUser> {
    return this.respondWithSession(res, await this.auth.setup(body, userAgentOf(req)))
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Anmelden' })
  @ApiZodBody(LoginDto)
  @ApiZodResponse(currentUserSchema)
  async login(
    @Body() body: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CurrentUser> {
    const ip = req.ip ?? req.socket.remoteAddress ?? 'unbekannt'
    // Vor argon2 prüfen: gesperrte Versuche kosten keine Rechenzeit.
    this.throttle.assertAllowed(ip, body.email)
    let session: AuthSession
    try {
      session = await this.auth.login(body, userAgentOf(req))
    } catch (error) {
      if (error instanceof UnauthorizedException) this.throttle.recordFailure(ip, body.email)
      throw error
    }
    this.throttle.recordSuccess(body.email)
    return this.respondWithSession(res, session)
  }

  /**
   * Tauscht das Erneuerungstoken gegen ein neues.
   *
   * Öffentlich, weil das Zugriffstoken hier abgelaufen sein darf — die
   * Berechtigung kommt aus dem Erneuerungs-Cookie.
   */
  @Public()
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sitzung erneuern' })
  @ApiZodResponse(currentUserSchema)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CurrentUser> {
    const token = refreshTokenOf(req)
    if (!token) {
      clearAuthCookies(res, this.config)
      throw new UnauthorizedException('Keine Sitzung vorhanden.')
    }
    try {
      return this.respondWithSession(res, await this.auth.refresh(token, userAgentOf(req)))
    } catch (error) {
      // Bei ungültigem Token die Cookies entfernen, sonst versucht das
      // Frontend endlos zu erneuern.
      clearAuthCookies(res, this.config)
      throw error
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Abmelden' })
  @ApiNoContent('Sitzung beendet')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout(refreshTokenOf(req))
    clearAuthCookies(res, this.config)
  }

  @Get('me')
  @ApiOperation({ summary: 'Angemeldeten Benutzer abfragen' })
  @ApiZodResponse(currentUserSchema)
  async me(@Auth() ctx: AuthContext): Promise<CurrentUser> {
    return this.auth.currentUser(ctx.userId, ctx.workspaceId)
  }

  // ── Einladungen ────────────────────────────────────────────────────────────

  /**
   * Der zurückgegebene Link enthält den Klartext-Token und ist die einzige
   * Gelegenheit, ihn zu sehen. Mangels SMTP-Zugang wird nichts versandt.
   */
  @Post('invitations')
  @HttpCode(201)
  @ApiOperation({ summary: 'Einladungslink erzeugen' })
  @ApiZodBody(CreateInvitationDto)
  @ApiZodResponse(createdInvitationSchema, { status: 201 })
  async createInvitation(
    @Auth() ctx: AuthContext,
    @Body() body: CreateInvitationDto,
  ): Promise<CreatedInvitationDto> {
    return this.auth.createInvitation(ctx.userId, body)
  }

  @Get('invitations')
  @ApiOperation({ summary: 'Einladungen auflisten' })
  @ApiZodResponse(invitationSchema, { isArray: true })
  async listInvitations(): Promise<InvitationDto[]> {
    return this.auth.listInvitations()
  }

  @Delete('invitations/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Einladung zurückziehen' })
  @ApiNoContent('Einladung zurückgezogen')
  async revokeInvitation(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.auth.revokeInvitation(id)
  }

  @Public()
  @Post('invitations/redeem')
  @HttpCode(201)
  @ApiOperation({ summary: 'Einladung einlösen und Konto anlegen' })
  @ApiZodBody(RedeemInvitationDto)
  @ApiZodResponse(currentUserSchema, { status: 201 })
  async redeemInvitation(
    @Body() body: RedeemInvitationDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CurrentUser> {
    return this.respondWithSession(res, await this.auth.redeemInvitation(body, userAgentOf(req)))
  }

  // ── Intern ─────────────────────────────────────────────────────────────────

  /**
   * Token gehen ausschliesslich als httpOnly-Cookie hinaus, nie im Antworttext.
   * Damit kommt kein JavaScript im Browser an sie heran.
   */
  private respondWithSession(res: Response, session: AuthSession): CurrentUser {
    setAuthCookies(res, this.config, {
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
    })
    return session.user
  }
}

function userAgentOf(req: Request): string | null {
  const value = req.headers['user-agent']
  return typeof value === 'string' ? value.slice(0, 500) : null
}

function refreshTokenOf(req: Request): string | undefined {
  return (req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE]
}
