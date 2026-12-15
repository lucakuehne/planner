import type { TaskDto } from '@planner/shared'
import { computed, ref, type Ref } from 'vue'
import { ApiError } from '@/api/client'
import { useUpdateTask } from '@/api/queries'
import { applyMove, gapAt, orderedBy, type MoveRequest } from '@/lib/task-order'

/**
 * Umsortieren in der eigenen Reihenfolge, für Liste und Board
 * (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 7.2 und 7.3).
 *
 * **Optimistisch:** Die neue Reihenfolge steht sofort da und geht dann an den
 * Server. Scheitert es, springt die Aufgabe zurück, und es erscheint «Das
 * Verschieben hat nicht geklappt». Die gemerkte Reihenfolge gilt, bis die
 * Liste nach dem letzten Zug neu geladen ist — sonst spränge die Zeile
 * zwischen Antwort und Neuladen kurz an den alten Platz.
 *
 * **Der Reihe nach:** Jeder Zug ist relativ zum optimistischen Stand des
 * vorigen gerechnet (Alt + ↓ dreimal schnell). Die PATCHes gehen deshalb
 * hintereinander, der nächste erst nach der Antwort des vorigen — sonst
 * könnte der Server sie in anderer Reihenfolge ausführen. Scheitert einer,
 * fallen die noch wartenden weg, und die Liste wird einmal neu geladen.
 */
export function useTaskReorder(items: Ref<readonly TaskDto[]>, refetch: () => Promise<unknown>) {
  const updateTask = useUpdateTask()
  const localOrder = ref<string[] | null>(null)
  const error = ref('')
  let pending = 0
  /** Die Kette der Züge; jeder wartet auf den vorigen. */
  let chain: Promise<unknown> = Promise.resolve()
  /** Steigt bei jedem Fehler: wartende Züge aus der Zeit davor entfallen. */
  let epoch = 0

  /** Die Aufgaben, wie das Gerät sie gerade zeigt. */
  const ordered = computed<TaskDto[]>(() =>
    localOrder.value ? orderedBy(items.value, localOrder.value) : [...items.value],
  )

  /**
   * Schickt einen Zug. `extra` kommt mit in denselben PATCH (Board: neuer
   * Status). Gibt den Fehler weiter, damit das Board seine Rückfragen
   * (Statussperre) stellen kann; die Liste zeigt ihn selbst. `false`, wenn
   * der Zug nach einem früheren Fehler entfiel (oder nichts zu tun war).
   */
  async function send(
    task: TaskDto,
    request: MoveRequest | null,
    extra: Record<string, unknown> = {},
  ): Promise<boolean> {
    if (request === null && Object.keys(extra).length === 0) return false
    error.value = ''
    if (request) {
      localOrder.value = applyMove(
        ordered.value.map((entry) => entry.id),
        task.id,
        request,
      )
    }
    pending += 1
    const mine = epoch
    const job = chain.then(async () => {
      if (mine !== epoch) return false
      await updateTask.mutateAsync({ id: task.id, body: { ...extra, ...(request ?? {}) } })
      return true
    })
    chain = job.catch(() => undefined)
    try {
      return await job
    } catch (caught) {
      // Zurück auf den Stand des Servers; wartende Züge entfallen.
      epoch += 1
      localOrder.value = null
      throw caught
    } finally {
      pending -= 1
      if (pending === 0) {
        // Neu geladen wird einmal nach dem letzten Zug.
        await refetch().catch(() => undefined)
        if (pending === 0) localOrder.value = null
      }
    }
  }

  /** Wie `send`, meldet einen Fehler aber selbst (Liste). `true`, wenn der Zug ankam. */
  async function sendQuietly(task: TaskDto, request: MoveRequest | null): Promise<boolean> {
    try {
      return await send(task, request)
    } catch (caught) {
      error.value =
        caught instanceof ApiError && caught.status !== 500
          ? `Das Verschieben hat nicht geklappt: ${caught.message}`
          : 'Das Verschieben hat nicht geklappt.'
      return false
    }
  }

  return {
    ordered,
    send,
    sendQuietly,
    error,
    isPending: computed(() => updateTask.isPending.value),
  }
}

/**
 * Die Lücke unter dem Zeiger in einer Liste bzw. Spalte (`[data-column]`),
 * gemessen an den Zeilen mit `data-task-id` **ohne** die gezogene.
 */
export function gapInContainer(containerKey: string, draggedId: string, y: number): number {
  const container = document.querySelector(`[data-column="${CSS.escape(containerKey)}"]`)
  if (!container) return 0
  const middles = [...container.querySelectorAll<HTMLElement>('[data-task-id]')]
    .filter((row) => row.dataset.taskId !== draggedId)
    .map((row) => {
      const box = row.getBoundingClientRect()
      return box.top + box.height / 2
    })
  return gapAt(middles, y)
}
