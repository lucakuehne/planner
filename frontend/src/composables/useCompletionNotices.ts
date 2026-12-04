import type { EventDto, EventStatus, TaskDto } from '@planner/shared'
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
  // beides zugleich sein.
  Partial<Pick<TaskDto, 'deadlineLockLabel'>>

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
 * Die Teile des Hinweises — oder `null`, wenn die Aufgabe weder Laden noch
 * Pakete hat (dann bleibt alles wie bisher: kein Hinweis).
 *
 * Der erste Teil ist der Titel, die übrigen stehen darunter.
 */
export function completionNoticeText(before: CompletedTaskFacts): CompletionNoticeText | null {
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
  }
}

/**
 * Hinweise nach dem Abhaken — in einer Komponente aufrufen (die Hooks
 * brauchen den Query-Client der Anwendung).
 */
export function useCompletionNotices() {
  const reopen = useReopenTask()
  const setEventStatus = useSetEventStatus()

  /** Nach erfolgreichem Abhaken; ohne Laden und Pakete geschieht nichts. */
  function announceCompletion(before: CompletedTaskFacts): void {
    const text = completionNoticeText(before)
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
