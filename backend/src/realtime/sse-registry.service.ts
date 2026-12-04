import { randomUUID } from 'node:crypto'
import { Injectable, type OnModuleDestroy } from '@nestjs/common'
import type { RealtimeEvent } from '@planner/shared'
import type { Response } from 'express'

/** Alle 20 Sekunden eine Kommentarzeile — hält Proxys und NAT-Tabellen wach. */
const HEARTBEAT_MS = 20_000

interface Session {
  id: string
  userId: string
  workspaceId: string
  res: Response
  counter: number
  heartbeat: NodeJS.Timeout
}

/**
 * Die offenen Live-Verbindungen dieses Prozesses.
 *
 * **Im Speicher, keine Tabelle:** ein hartes Prozessende hinterliesse dort
 * Karteileichen, die aussehen wie anwesende Benutzer. Die Annahme dahinter:
 * ein Server oder wenige Prozesse, verbunden über den Postgres-Bus. Wer
 * mehrere Knoten hinter einen Lastverteiler stellt, braucht Klebrigkeit
 * oder einen echten Nachrichtenvermittler.
 */
@Injectable()
export class SseRegistryService implements OnModuleDestroy {
  /** Wechselt mit jedem Start — daran erkennt ein Client, dass er neu laden muss. */
  readonly bootId = randomUUID()

  private readonly sessions = new Map<string, Session>()
  private readonly byUser = new Map<string, Set<string>>()

  /** Öffnet einen Strom und meldet dem Client seine Sitzung. */
  open(res: Response, user: { userId: string; workspaceId: string }, lastEventId?: string): string {
    const id = randomUUID()
    const session: Session = {
      id,
      userId: user.userId,
      workspaceId: user.workspaceId,
      res,
      counter: 0,
      heartbeat: setInterval(() => this.write(session, ': ping\n\n'), HEARTBEAT_MS),
    }
    this.sessions.set(id, session)
    const own = this.byUser.get(user.userId) ?? new Set<string>()
    own.add(id)
    this.byUser.set(user.userId, own)

    res.on('close', () => this.close(id))

    this.send(session, 'hello', { sessionId: id, bootId: this.bootId })
    // Ohne Wiedergabepuffer ist jede Wiederverbindung eine mögliche Lücke:
    // der Client soll alles neu laden. Die `id:`-Zeilen stehen trotzdem von
    // Anfang an da, damit ein Puffer später ohne Clientänderung kommt.
    if (lastEventId) this.send(session, 'resync', {})
    return id
  }

  /**
   * Stellt ein Änderungsereignis allen Sitzungen dieser Benutzer zu — aber
   * nur denen, die im Mandanten des Ereignisses arbeiten.
   *
   * Heute hat jede Person genau einen Mandanten, und der Filter ändert
   * nichts. Sobald jemand in zweien Mitglied ist, bekäme ein Tab sonst Zeiger
   * aus dem anderen — harmlos, weil der Nachlader die Rechte prüft, aber
   * unnötige Abfragen und ein Leck an Ids.
   */
  deliver(userIds: readonly string[], event: RealtimeEvent): void {
    for (const userId of userIds) {
      for (const sessionId of this.sessionsOf(userId, event.workspace_id)) {
        const session = this.sessions.get(sessionId)
        if (session) this.send(session, 'change', event)
      }
    }
  }

  /** Stellt genau einer Sitzung zu — nur, wenn sie diesem Benutzer und Mandanten gehört. */
  deliverTo(sessionId: string, userId: string, event: RealtimeEvent): boolean {
    const session = this.sessions.get(sessionId)
    if (!session || session.userId !== userId || session.workspaceId !== event.workspace_id) {
      return false
    }
    this.send(session, 'change', event)
    return true
  }

  /** Die Sitzungen eines Benutzers in diesem Prozess. */
  sessionsOf(userId: string, workspaceId?: string): string[] {
    const ids = [...(this.byUser.get(userId) ?? [])]
    if (!workspaceId) return ids
    return ids.filter((id) => this.sessions.get(id)?.workspaceId === workspaceId)
  }

  onModuleDestroy(): void {
    for (const id of [...this.sessions.keys()]) {
      const session = this.sessions.get(id)
      session?.res.end()
      this.close(id)
    }
  }

  private send(session: Session, event: string, data: unknown): void {
    session.counter += 1
    this.write(
      session,
      `id: ${this.bootId}:${session.counter}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
    )
  }

  private write(session: Session, chunk: string): void {
    if (session.res.writableEnded) return
    session.res.write(chunk)
  }

  private close(id: string): void {
    const session = this.sessions.get(id)
    if (!session) return
    clearInterval(session.heartbeat)
    this.sessions.delete(id)
    const own = this.byUser.get(session.userId)
    own?.delete(id)
    if (own && own.size === 0) this.byUser.delete(session.userId)
  }
}
