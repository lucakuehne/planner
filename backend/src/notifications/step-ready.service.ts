import { Injectable, Logger } from '@nestjs/common'
import { DataSource } from 'typeorm'
import { ChangeFeedService } from '../activity/change-feed.service'
import { hasOpenBlockerSql } from '../tasks/task-mapper'
import { NotificationsService, type CreatedNotification } from './notifications.service'
import { reminderRecipients } from './recipients'

/** Was länger vorbei ist, meldet niemand mehr — wie bei den Erinnerungen. */
const CATCH_UP_MS = 24 * 60 * 60_000
/** So viele je Durchgang der Kontrolle; der Rest folgt eine Minute später. */
const SWEEP_LIMIT = 200
/** Der Titel einer Benachrichtigung wird bei 300 Zeichen gekappt. */
const MAX_NAME = 120

/**
 * «Wäsche waschen: «In den Trockner» ist bereit» — wenn eine Wartezeit endet
 * (`docs/entwurf-mehrteilige-aufgaben.md`, 6.4).
 *
 * Zwei Wege rufen `fire`: der Auftrag, den `recomputeReadiness` auf die Minute
 * einstellt, und jede Minute `sweep`, falls einer verloren ging. Einmalig macht
 * es `tasks.ready_notice`: Wer die Marke löscht, meldet.
 *
 * Aufträge werden nie zurückgezogen. Ein veralteter trifft auf ein anderes
 * `ready_at` und tut nichts.
 */
@Injectable()
export class StepReadyService {
  private readonly logger = new Logger('Wartezeit')

  constructor(
    private readonly dataSource: DataSource,
    private readonly changeFeed: ChangeFeedService,
    private readonly notifications: NotificationsService,
  ) {}

  /** `false`: nichts zu melden — überholt, schon gemeldet, erledigt, gelöscht oder blockiert. */
  async fire(taskId: string, readyAt: Date, now: Date = new Date()): Promise<boolean> {
    const created: CreatedNotification[] = []
    const fired = await this.changeFeed.inTransaction(async (wc) => {
      const db = wc.manager
      const [rows] = await db.query<
        [
          Array<{
            workspace_id: string
            title: string
            assignee_user_id: string | null
            parent_title: string | null
          }>,
          number,
        ]
      >(
        `UPDATE tasks t SET ready_notice = false
           FROM statuses s
          WHERE t.id = $1 AND t.ready_notice AND t.ready_at = $2 AND t.ready_at <= $3
            AND s.id = t.status_id AND s.category NOT IN ('DONE', 'CANCELLED')
            AND t.deleted_at IS NULL
            AND NOT ${hasOpenBlockerSql('t')}
            AND (t.parent_task_id IS NULL
                 OR EXISTS (SELECT 1 FROM tasks p JOIN statuses ps ON ps.id = p.status_id
                             WHERE p.id = t.parent_task_id AND p.deleted_at IS NULL
                               AND ps.category NOT IN ('DONE', 'CANCELLED')))
         RETURNING t.workspace_id, t.title, t.assignee_user_id,
                   (SELECT p.title FROM tasks p WHERE p.id = t.parent_task_id) AS parent_title`,
        [taskId, readyAt, now],
      )
      const task = rows[0]
      if (!task) return false

      if (now.getTime() - readyAt.getTime() <= CATCH_UP_MS) {
        const recipients = await reminderRecipients(db, {
          workspaceId: task.workspace_id,
          assigneeUserId: task.assignee_user_id,
        })
        // Fehlt die Zeile der Einstellungen, gilt die Vorgabe: ein.
        const willing = await db.query<Array<{ id: string }>>(
          `SELECT u.id FROM users u LEFT JOIN user_settings us ON us.user_id = u.id
            WHERE u.id = ANY($1::uuid[]) AND COALESCE(us.step_ready_enabled, true)`,
          [recipients],
        )
        for (const { id: userId } of willing) {
          const notification = await this.notifications.insert(
            {
              userId,
              workspaceId: task.workspace_id,
              kind: 'REMINDER',
              title: readyTitle(task.title, task.parent_title),
              link: { entityType: 'TASK', entityId: taskId },
              dedupeKey: `step-ready:${taskId}:${readyAt.toISOString()}`,
            },
            db,
          )
          if (notification) created.push(notification)
        }
      }

      // Auch wenn niemand eine Meldung will: Offene Ansichten sollen den Schritt
      // jetzt als bereit zeigen. Kein Verlauf, keine Regel, niemand hat etwas getan.
      wc.realtime.push({
        event: {
          entity_type: 'TASK',
          entity_id: taskId,
          op: 'updated',
          workspace_id: task.workspace_id,
        },
      })
      return true
    }, null)
    await this.notifications.announce(created)
    return fired
  }

  /** Jede Minute: was fällig ist und noch niemand gemeldet hat. */
  async sweep(now: Date = new Date()): Promise<number> {
    const due = await this.dataSource.query<Array<{ id: string; ready_at: Date }>>(
      `SELECT id, ready_at FROM tasks WHERE ready_notice AND ready_at <= $1
        ORDER BY ready_at, id LIMIT ${SWEEP_LIMIT}`,
      [now],
    )
    let count = 0
    for (const { id, ready_at: readyAt } of due) {
      try {
        if (await this.fire(id, readyAt, now)) {
          count += 1
          continue
        }
        // Nichts zu melden, etwa weil die Aufgabe darüber zu ist: nicht jede
        // Minute wieder ansehen.
        await this.dataSource.query(
          `UPDATE tasks SET ready_notice = false WHERE id = $1 AND ready_at = $2 AND ready_notice`,
          [id, readyAt],
        )
      } catch (error) {
        this.logger.warn(
          `Aufgabe ${id} nicht gemeldet, der nächste Durchgang holt es nach: ${error}`,
        )
      }
    }
    return count
  }
}

function readyTitle(title: string, parentTitle: string | null): string {
  const step = `«${shorten(title)}» ist bereit`
  return parentTitle === null ? step : `${shorten(parentTitle)}: ${step}`
}

function shorten(name: string): string {
  return name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1).trimEnd()}…` : name
}
