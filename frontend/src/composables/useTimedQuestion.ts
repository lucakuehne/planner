import { isWaiting } from '@planner/shared'
import { shallowRef, watch, type ShallowRef } from 'vue'
import { useNow } from '@/composables/useNow'

/**
 * Eine Rückfrage, die sich mit der Zeit erledigt: «Erst ab 11:10 bereit.
 * Trotzdem erledigen?» verschwindet um 11:10 von selbst. Ohne `until` bleibt
 * sie, bis jemand antwortet.
 */
export function useTimedQuestion<T extends { until: string | null }>(): ShallowRef<T | null> {
  const question = shallowRef(null) as ShallowRef<T | null>
  const now = useNow()
  watch(now, () => {
    const until = question.value?.until
    if (until && !isWaiting(until, now.value)) question.value = null
  })
  return question
}
