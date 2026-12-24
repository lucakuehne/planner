import { isOpen, type EventDto, type EventStatus, type TaskDto } from '@planner/shared'
import { useReopenTask, useSetEventStatus } from '@/api/queries'
import { showNotice } from '@/composables/useNotices'

/**
 * Die Rückmeldung nach dem Abhaken eines Einkaufs oder Gangs.
 *
 * Hakt man einen Gang ab, erledigt der Server still die Pakete daran (Folge 5)
 * — und ein Einkauf lässt die Artikel, die man nicht bekommen hat, auf der
 * Liste. Beides geschieht ausserhalb des Blickfelds. Ein Hinweis sagt es,
 * und «Rückgängig» öffnet die Aufgabe wieder, was die Pakete mit zurücknimmt.
 *
 * Dasselbe gilt für eine Aufgabe, deren letzter Schritt eben erledigt wurde:
 * Ein Ablauf schliesst sich selbst mit ab
 * (`docs/entwurf-mehrteilige-aufgaben.md`, 6.7). «Rückgängig» öffnet den
 * Schritt und damit auch sie.
 *
 * Die Zahlen stammen aus dem Stand **vor** dem Abhaken (aus dem Cache des
 * Aufrufers): danach zählt der Server die erledigten Pakete nicht mehr.
 */

/** Was der Hinweis über eine abgehakte Aufgabe wissen muss. */
export type CompletedTaskFacts = Pick<
  TaskDto,
  'id' | 'shopId' | 'shipmentCount' | 'shopOpenItemCount'
> &
  // Optional: sagt, ob die Pakete abgeholt oder abgegeben wurden. Ohne sie
  // bleibt der Hinweis bei «abgeholt/abgegeben» — ein Gang zur Post kann
  // beides zugleich sein. `parent`: die Elternaufgabe, wenn es ein Schritt ist.
  Partial<Pick<TaskDto, 'deadlineLockLabel' | 'parent'>>

export interface CompletionNoticeText {
  title: string
  body: string
}

function packages(count: number): string {
  return count === 1 ? '1 Paket' : `${count} Pakete`
}

function packageVerb(label: string | null | undefined): string {
  if (label === 'aus Abholfrist') return 'abgeholt'
  if (label === 'aus Abgabefrist') return 'abgegeben'
  return 'abgeholt/abgegeben'
}

/**
 * Der Hinweis — oder `null`, wenn sich nichts ausserhalb der Aufgabe selbst
 * geändert hat.
 *
 * `after` ist die Antwort auf das Abhaken: War die Elternaufgabe vorher offen
 * und ist sie jetzt erledigt, hat sie sich mit diesem Schritt abgeschlossen.
 * Es bleibt bei einem Hinweis; der zum Gang steht dann mit darunter.
 */
export function completionNoticeText(
  before: CompletedTaskFacts,
  after?: Pick<TaskDto, 'parent'>,
): CompletionNoticeText | null {
  const errand = errandNoticeText(before)
  const parent = after?.parent
  const parentClosed =
    parent?.statusCategory === 'DONE' &&
    before.parent?.id === parent.id &&
    isOpen(before.parent.statusCategory)
  if (!parentClosed) return errand
  return {
    title: 'Alle Schritte erledigt',
    body: [`«${parent.title}» ist abgeschlossen.`, errand?.title, errand?.body]
      .filter(Boolean)
      .join(' · '),
  }
}

/**
 * Der Teil zu Laden und Paketen — `null`, wenn die Aufgabe beides nicht hat.
 * Der erste Teil ist der Titel, die übrigen stehen darunter.
 */
function errandNoticeText(before: CompletedTaskFacts): CompletionNoticeText | null {
  const hasShop = Boolean(before.shopId)
  if (!hasShop && before.shipmentCount <= 0) return null

  const parts: string[] = []
  if (hasShop) parts.push('Einkauf erledigt')
  if (before.shipmentCount > 0) {
    parts.push(
      `${packages(before.shipmentCount)} als ${packageVerb(before.deadlineLockLabel)} markiert`,
    )
  }
  const openItems = before.shopOpenItemCount ?? 0
  if (hasShop && openItems > 0) parts.push(`${openItems} Artikel noch offen`)

  const [title, ...rest] = parts
  return { title: title!, body: rest.join(' · ') }
}

/** Nur die Felder, die der Hinweis braucht — eine Momentaufnahme vor dem Abhaken. */
export function completionFactsOf(task: CompletedTaskFacts): CompletedTaskFacts {
  return {
    id: task.id,
    shopId: task.shopId,
    shipmentCount: task.shipmentCount,
    shopOpenItemCount: task.shopOpenItemCount,
    deadlineLockLabel: task.deadlineLockLabel ?? null,
    parent: task.parent ?? null,
  }
}

/**
 * Hinweise nach dem Abhaken — in einer Komponente aufrufen (die Hooks
 * brauchen den Query-Client der Anwendung).
 */
export function useCompletionNotices() {
  const reopen = useReopenTask()
  const setEventStatus = useSetEventStatus()

  /** Nach erfolgreichem Abhaken, `after` ist die Antwort des Servers. Meist gibt es nichts zu sagen. */
  function announceCompletion(before: CompletedTaskFacts, after?: Pick<TaskDto, 'parent'>): void {
    const text = completionNoticeText(before, after)
    if (!text) return
    showNotice(text.title, text.body, {
      label: 'Rückgängig',
      run: async () => {
        await reopen.mutateAsync(before.id)
      },
    })
  }

  /**
   * Ein Lieferfenster auf «Durchgeführt» gesetzt: die Sendung gilt damit als
   * erhalten (Folge 4). Rückgängig setzt den Termin auf seinen alten Status,
   * und der Server nimmt das Erhalten mit zurück.
   */
  function announceEventCompleted(
    event: Pick<EventDto, 'id' | 'shipmentId' | 'title'>,
    previousStatus: EventStatus,
  ): void {
    if (!event.shipmentId || previousStatus === 'COMPLETED') return
    showNotice('Sendung als erhalten markiert', event.title, {
      label: 'Rückgängig',
      run: async () => {
        await setEventStatus.mutateAsync({ id: event.id, status: previousStatus })
      },
    })
  }

  return { announceCompletion, announceEventCompleted }
}
