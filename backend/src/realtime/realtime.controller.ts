import { Controller, Get, Req, Res } from '@nestjs/common'
import { ApiExcludeEndpoint } from '@nestjs/swagger'
import type { Request, Response } from 'express'
import { Auth, type AuthContext } from '../auth/auth-context'
import { SseRegistryService } from './sse-registry.service'

/**
 * Der Live-Strom: `GET /api/v1/stream` (Server-Sent Events).
 *
 * Mit rohem `@Res()` statt Nests `@Sse()`: der Dekorator setzt seine
 * Kopfzeilen selbst und lässt `X-Accel-Buffering: no` nicht durch — ohne
 * das puffert ein vorgelagerter Proxy den Strom, bis nichts mehr ankommt.
 *
 * Über den Strom gehen nur Zeiger (was hat sich geändert), nie Inhalte. Wer
 * mehr braucht, holt es über die normale Schnittstelle — mit derselben
 * Rechteprüfung wie überall.
 */
@Controller('stream')
export class RealtimeController {
  constructor(private readonly registry: SseRegistryService) {}

  @Get()
  @ApiExcludeEndpoint()
  open(@Auth() ctx: AuthContext, @Req() req: Request, @Res() res: Response): void {
    res.status(200)
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
    res.setHeader('Cache-Control', 'no-cache, no-transform')
    res.setHeader('Connection', 'keep-alive')
    res.setHeader('X-Accel-Buffering', 'no')
    res.flushHeaders()
    // Wie lange der Browser vor einem Wiederverbinden wartet.
    res.write('retry: 3000\n\n')

    const lastEventId = req.header('last-event-id') ?? undefined
    this.registry.open(res, ctx, lastEventId)
  }
}
