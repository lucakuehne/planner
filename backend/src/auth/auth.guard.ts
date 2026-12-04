import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { Request } from 'express'
import { ACCESS_COOKIE } from './auth-cookies'
import { IS_PUBLIC_KEY, type AuthContext } from './auth-context'
import { TokenService } from './token.service'

/**
 * Global registriert: jede Route ist geschuetzt, solange sie nicht
 * ausdruecklich @Public() traegt.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    if (isPublic) return true

    const request = context.switchToHttp().getRequest<Request & { authContext?: AuthContext }>()

    const token = (request.cookies as Record<string, string> | undefined)?.[ACCESS_COOKIE]
    if (!token) throw new UnauthorizedException('Nicht angemeldet.')

    const payload = this.tokens.verifyAccessToken(token)
    request.authContext = { userId: payload.sub, workspaceId: payload.wsid }
    return true
  }
}
