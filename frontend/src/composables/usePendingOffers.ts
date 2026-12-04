import { ref } from 'vue'

/**
 * Vorschläge, die der Server genau diesem Tab vorgelegt hat.
 *
 * Der Live-Strom legt hier ab, der `PendingEventHost` holt ab. Eine
 * Warteschlange und kein einzelner Wert: kommen zwei kurz nacheinander,
 * soll der zweite nicht den ersten überschreiben.
 */
const queue = ref<string[]>([])

export function offerReceived(pendingId: string): void {
  if (!queue.value.includes(pendingId)) queue.value = [...queue.value, pendingId]
}

export function usePendingOffers() {
  return {
    queue,
    take(): string | undefined {
      const [first, ...rest] = queue.value
      queue.value = rest
      return first
    },
  }
}
