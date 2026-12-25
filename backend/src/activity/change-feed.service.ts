import { randomUUID } from 'node:crypto'
import { Injectable } from '@nestjs/common'
import {
  startCascade,
  toCascadeSnapshot,
  type CascadeSnapshot,
  type ChangeOrigin,
  type RealtimeEvent,
  type TriggerSignal,
} from '@planner/shared'
import { DataSource, type EntityManager } from 'typeorm'
import type { AuthContext } from '../auth/auth-context'
import { currentRequest } from '../common/request-context'
import { AutomationOutbox } from '../automation/automation-outbox.entity'
import { ActivityLog } from './activity-log.entity'
import type { ActivityEntityType } from './activity-log.entity'
import type { ActivityEntry } from './activity.service'

/** Verlaufstyp → Live-Typ. Was fehlt, geht nicht an die Browser. */
const LIVE_ENTITY_TYPES: Partial<Record<ActivityEntityType, RealtimeEvent['entity_type']>> = {
  TASK: 'TASK',
  EVENT: 'EVENT',
  EVENT_SERIES: 'EVENT',
  SHOP: 'SHOP',
  PROCUREMENT_ITEM: 'PROCUREMENT_ITEM',
  SHIPMENT: 'SHIPMENT',
}

/**
 * Was ein Fachdienst braucht, um eine Änderung zu melden.
 *
 * **Pflicht, nicht optional.** Ein optionaler Manager wird erfahrungsgemäss
 * weggelassen — dann landet der Verlaufseintrag ausserhalb der Transaktion,
 * und ein Rollback nimmt die Änderung zurück, den Eintrag aber nicht.
 */
export interface WriteContext {
  manager: EntityManager
  origin: ChangeOrigin
  /** Die Kaskade, zu der diese Änderung gehört. Alle Meldungen eines Vorgangs teilen sie. */
  cascade: CascadeSnapshot
  /** Die Live-Sitzung der auslösenden Anfrage — für Termin-Vorschläge (ab Paket 8). */
  sessionId: string | null
  /** Der Regellauf, dessen Aktion diese Änderung ist. `null` bei Handänderungen. */
  automationRunId: string | null
  /**
   * Die in dieser Transaktion entstandenen Outbox-Zeilen — für den Anstoss
   * nach dem Commit. Geteilt mit abgeleiteten Kontexten derselben Transaktion.
   */
  outboxIds: string[]
  /** Was die offenen Browser nach dem Commit erfahren sollen. */
  realtime: RealtimeNotice[]
  /** Künftige Zeitpunkte, zu denen Aufgaben bereit werden: nach dem Commit ein Auftrag. */
  readyJobs: ReadyJob[]
  /**
   * Keine Outbox-Zeilen: das Zurücknehmen einer Regeländerung soll keine
   * Regeln auslösen — sonst täte die nächste Regel es gleich wieder.
   */
  quiet?: boolean
}

/** «Diese Aufgabe wird dann bereit.» Ist `readyAt` überholt, tut der Auftrag nichts. */
export interface ReadyJob {
  taskId: string
  readyAt: Date
}

/** Was nach dem Commit hinausgeht. */
export type CommitSink = Pick<WriteContext, 'outboxIds' | 'realtime' | 'readyJobs'>

/** Ein Live-Ereignis — es geht an alle Mitglieder des Mandanten im Ereignis. */
export interface RealtimeNotice {
  event: RealtimeEvent
  /**
   * Nur an diese Benutzer statt an alle Mitglieder des Mandanten. Für Dinge,
   * die genau einer Person gehören — ein Termin-Vorschlag etwa: andere dürfen
   * nicht einmal erfahren, dass es ihn gab.
   */
  userIds?: string[]
}

export interface ChangeFeedEntry extends ActivityEntry {
  /** Der Mandant des **Objekts**. */
  workspaceId: string
  /** Fehlt es oder ist es leer, entsteht **keine** Outbox-Zeile — nur der Verlaufseintrag. */
  signals?: readonly TriggerSignal[]
  /**
   * `false`: nur die Outbox-Zeile, kein Verlaufseintrag — für Änderungen,
   * die eine Regel sehen muss, der Verlauf aber nicht zeigt (Tags).
   */
  logActivity?: boolean
}

/** Eine frische Kaskade: Tiefe 0, noch keine Regel, nichts verbraucht. */
export function freshCascade(now: Date = new Date()): CascadeSnapshot {
  return toCascadeSnapshot(startCascade(randomUUID(), now))
}

/** Der Schreibkontext einer Benutzeranfrage. */
export function userWriteContext(
  manager: EntityManager,
  sessionId: string | null = null,
): WriteContext {
  return {
    manager,
    origin: 'USER',
    cascade: freshCascade(),
    sessionId,
    automationRunId: null,
    outboxIds: [],
    realtime: [],
    readyJobs: [],
  }
}

/**
 * Der Schreibkontext eingebauter Abläufe („X nach Erledigung").
 *
 * Eigene Kaskade: der Nachfolger ist fachlich eine von Hand angelegte Aufgabe
 * und darf nicht in die Zählung der Regelkette fallen, die das Abhaken
 * vielleicht auslöst.
 */
export function systemWriteContext(parent: WriteContext): WriteContext {
  return {
    manager: parent.manager,
    origin: 'SYSTEM',
    cascade: freshCascade(),
    sessionId: null,
    automationRunId: null,
    outboxIds: parent.outboxIds,
    realtime: parent.realtime,
    readyJobs: parent.readyJobs,
    // Auch die Folgen eines stillen Vorgangs bleiben still.
    ...(parent.quiet ? { quiet: true } : {}),
  }
}

/**
 * Die Naht zwischen Fachdiensten und Automatisierung.
 *
 * Ein Fachdienst weiss nichts von Regeln — er meldet, was er getan hat. Hier
 * entstehen daraus zwei Zeilen auf **demselben** Manager: der
 * Verlaufseintrag und, wenn es Signale gibt, der Outbox-Eintrag, den der
 * Dispatcher abholt. Beide stehen genau dann in der Datenbank, wenn die
 * Änderung selbst dort steht.
 */
@Injectable()
export class ChangeFeedService {
  private readonly listeners: Array<(outboxIds: string[]) => void> = []
  private readonly realtimeListeners: Array<(notices: RealtimeNotice[]) => void> = []
  private readonly readyListeners: Array<(jobs: ReadyJob[]) => void> = []

  constructor(private readonly dataSource: DataSource) {}

  /**
   * Meldet nach jedem Commit die neuen Outbox-Zeilen — der Anstoss für den
   * Dispatcher. Nur eine Abkürzung: geht er verloren, holt der Kehrbesen die
   * Zeile nach spätestens einer Minute. Deshalb nach dem Commit und ohne,
   * dass ein Fehler hier die Anfrage scheitern lässt.
   */
  onCommitted(listener: (outboxIds: string[]) => void): void {
    this.listeners.push(listener)
  }

  /** Meldet nach jedem Commit, was die offenen Browser erfahren sollen. */
  onRealtime(listener: (notices: RealtimeNotice[]) => void): void {
    this.realtimeListeners.push(listener)
  }

  /** Meldet nach jedem Commit, welche Aufgaben wann bereit werden. */
  onReadyJobs(listener: (jobs: ReadyJob[]) => void): void {
    this.readyListeners.push(listener)
  }

  /**
   * Nach dem Commit rufen — `inTransaction` tut es selbst, der Dispatcher mit
   * seiner eigenen Transaktion ruft es von Hand.
   */
  afterCommit(sink: CommitSink): void {
    // Weder Anstoss noch Live-Ereignis dürfen eine Antwort scheitern lassen.
    if (sink.outboxIds.length > 0) {
      for (const listener of this.listeners) {
        try {
          listener([...sink.outboxIds])
        } catch {
          // bewusst verschluckt
        }
      }
    }
    if (sink.realtime.length > 0) {
      for (const listener of this.realtimeListeners) {
        try {
          listener([...sink.realtime])
        } catch {
          // bewusst verschluckt
        }
      }
    }
    if (sink.readyJobs.length > 0) {
      for (const listener of this.readyListeners) {
        try {
          listener([...sink.readyJobs])
        } catch {
          // bewusst verschluckt: die minütliche Kontrolle meldet es auch ohne Auftrag
        }
      }
    }
  }

  async record(ctx: AuthContext, wc: WriteContext, entry: ChangeFeedEntry): Promise<void> {
    if (entry.logActivity !== false) {
      const log = wc.manager.getRepository(ActivityLog)
      await log.save(
        log.create({
          workspaceId: ctx.workspaceId,
          entityType: entry.entityType,
          entityId: entry.entityId,
          action: entry.action,
          actorUserId: ctx.userId,
          changes: entry.changes ?? [],
          automationRunId: wc.automationRunId,
        }),
      )
    }

    const live = liveEventOf(entry)
    if (live) wc.realtime.push({ event: live })

    const signals = wc.quiet ? [] : (entry.signals ?? [])
    if (signals.length === 0) return
    if (entry.entityType !== 'TASK' && entry.entityType !== 'EVENT') return

    const outbox = wc.manager.getRepository(AutomationOutbox)
    const row = await outbox.save(
      outbox.create({
        workspaceId: entry.workspaceId,
        actorUserId: ctx.userId,
        entityType: entry.entityType,
        entityId: entry.entityId,
        signals: [...signals],
        origin: wc.origin,
        cascadeId: wc.cascade.cascadeId,
        cascadeDepth: wc.cascade.depth,
        cascadeRuleChain: [...wc.cascade.ruleChain],
        sessionId: wc.sessionId,
        parentRunId: wc.automationRunId,
      }),
    )
    wc.outboxIds.push(row.id)
  }

  /**
   * Führt eine Schreiboperation in einer Transaktion mit Benutzerkontext aus.
   *
   * Der kurze Weg für die Fachdienste: Transaktion öffnen, Schreibkontext
   * bauen, Arbeit tun — alles, was `work` über `record` meldet, teilt sich
   * eine Kaskade.
   */
  async inTransaction<T>(
    work: (wc: WriteContext) => Promise<T>,
    sessionId: string | null = currentRequest().sessionId,
  ): Promise<T> {
    const sink: CommitSink = { outboxIds: [], realtime: [], readyJobs: [] }
    const result = await this.dataSource.transaction((manager) => {
      const wc = userWriteContext(manager, sessionId)
      sink.outboxIds = wc.outboxIds
      sink.realtime = wc.realtime
      sink.readyJobs = wc.readyJobs
      return work(wc)
    })
    this.afterCommit(sink)
    return result
  }
}

/**
 * Was ein Verlaufseintrag für die offenen Browser bedeutet.
 *
 * Grob mit Absicht: der Client lädt die betroffenen Ansichten neu, er
 * braucht nur das Objekt und ob es neu, geändert oder weg ist. Eine
 * Serienänderung betrifft Termine — der Client kennt keine Serien als
 * eigene Ansicht. Läden, Artikel und Sendungen melden sich unter ihrem
 * eigenen Namen (die Outbox bleibt Aufgaben und Terminen vorbehalten).
 */
function liveEventOf(entry: ChangeFeedEntry): RealtimeEvent | null {
  const entityType = LIVE_ENTITY_TYPES[entry.entityType] ?? null
  if (!entityType) return null
  const op =
    entry.action === 'created' ? 'created' : entry.action === 'deleted' ? 'deleted' : 'updated'
  return { entity_type: entityType, entity_id: entry.entityId, op, workspace_id: entry.workspaceId }
}
