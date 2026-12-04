import type { ProcurementUndoDto, ShipmentActionResultDto } from '@planner/shared'
import { useQueryClient } from '@tanstack/vue-query'
import {
  postItemAcquire,
  useDeleteShipment,
  useMergeShipment,
  useRemoveDeliveryWindow,
  useSetShipmentDone,
  useUnplanErrand,
  useUnreadyShipment,
} from '@/api/queries'
import { qk } from '@/api/queryKeys'
import { showNotice } from '@/composables/useNotices'

/**
 * «Rückgängig» für Besorgen-Handlungen.
 *
 * Der Server beschreibt in jeder Antwort, wie sich die Handlung zurücknehmen
 * lässt (`undo`), statt selbst einen Rückgängig-Speicher zu führen. Hier wird
 * die Beschreibung mit dem passenden Gegen-Endpunkt ausgeführt. `undo = null`
 * heisst: es war schon so — dann gibt es auch nichts anzubieten.
 *
 * Die Mutationen leben über das Aushängen der aufrufenden Komponente hinaus
 * (der Hinweis bleibt stehen, wenn der Dialog schon zu ist); TanStack führt
 * eine angestossene Mutation samt `onSuccess` trotzdem zu Ende.
 */
export function useProcurementUndo() {
  const queryClient = useQueryClient()
  const deleteShipment = useDeleteShipment()
  const mergeShipment = useMergeShipment()
  const setDone = useSetShipmentDone()
  const unready = useUnreadyShipment()
  const unplan = useUnplanErrand()
  const removeWindow = useRemoveDeliveryWindow()

  async function runUndo(undo: ProcurementUndoDto): Promise<void> {
    try {
      switch (undo.kind) {
        case 'DELETE_SHIPMENT':
          await deleteShipment.mutateAsync(undo.shipmentId)
          return
        case 'MERGE_SHIPMENT':
          await mergeShipment.mutateAsync({
            id: undo.shipmentId,
            body: { intoShipmentId: undo.intoShipmentId },
          })
          return
        case 'SET_SHIPMENT_DONE':
          await setDone.mutateAsync({ id: undo.shipmentId, body: { done: undo.done } })
          return
        case 'UNREADY_SHIPMENT':
          await unready.mutateAsync({ id: undo.shipmentId })
          return
        case 'UNPLAN_ERRAND':
          await unplan.mutateAsync({ id: undo.shipmentId })
          return
        case 'REMOVE_DELIVERY_WINDOW':
          await removeWindow.mutateAsync({ id: undo.shipmentId })
          return
        case 'SET_ITEM_ACQUIRED':
          // Bewusst ohne Laden: ein Rückgängig ist kein Gang durch den Laden
          // und soll die Gangreihenfolge nicht verbiegen.
          await postItemAcquire(undo.itemId, { acquired: undo.acquired })
          void queryClient.invalidateQueries({ queryKey: qk.procurement.all })
          void queryClient.invalidateQueries({ queryKey: ['today'] })
          return
      }
    } catch (error) {
      showNotice(
        'Rückgängig',
        error instanceof Error && error.message
          ? error.message
          : 'Das liess sich nicht rückgängig machen.',
      )
    }
  }

  /**
   * Meldet eine Handlung — mit «Rückgängig», sofern der Server eines anbietet.
   */
  function announce(title: string, body: string, undo: ProcurementUndoDto | null): void {
    if (undo) showNotice(title, body, { label: 'Rückgängig', run: () => runUndo(undo) })
    else showNotice(title, body)
  }

  /** Wie `announce`, direkt aus einer Antwort. */
  function announceResult(title: string, body: string, result: ShipmentActionResultDto): void {
    announce(title, body, result.undo)
  }

  return { runUndo, announce, announceResult }
}
