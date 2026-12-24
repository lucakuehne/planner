import type { DictationSampleRequest } from '@planner/shared'
import { useQueryClient } from '@tanstack/vue-query'
import { onScopeDispose } from 'vue'
import { sendDictationSample, useSettings } from '@/api/queries'
import { qk } from '@/api/queryKeys'
import { LIVE_RECONNECTED_EVENT } from '@/composables/useServerEvents'
import { createSampleOutbox, indexedDbOutbox } from '@/lib/dictation-sample-outbox'
import { useSessionStore } from '@/stores/session'

/** Wer gerade angemeldet ist und was nach dem Senden geschieht; gesetzt vom Baustein. */
let person: () => { workspaceId: string; userId: string } | null = () => null
let onSent: () => void = () => undefined

const outbox = createSampleOutbox({
  backend: indexedDbOutbox(),
  send: async (request) => {
    await sendDictationSample(request)
    onSent()
  },
  person: () => person(),
  now: () => Date.now(),
  setTimer: (run, ms) => void setTimeout(run, ms),
})

/**
 * Diktate zum Verbessern aufbewahren: Meldungen in den Postausgang legen und
 * im Hintergrund senden. Kehrt sofort zurück und wirft nie; das Übernehmen
 * merkt davon nichts. Ob gespeichert wird, entscheidet der Server; ist der
 * Schalter hier als «aus» bekannt, geht gar nichts erst hinaus.
 *
 * `runner`: stösst den Postausgang beim Start und nach wiedergekehrtem
 * Empfang an (einmal, in der `AppShell` über `provideDictation`).
 */
export function useDictationSamples(options: { runner?: boolean } = {}) {
  const session = useSessionStore()
  const settings = useSettings()
  const queryClient = useQueryClient()

  person = () =>
    session.user ? { workspaceId: session.user.workspaceId, userId: session.user.id } : null
  onSent = () => void queryClient.invalidateQueries({ queryKey: qk.dictation.samples() })

  if (options.runner && typeof window !== 'undefined') {
    const flush = () => void outbox.flush()
    window.addEventListener('online', flush)
    window.addEventListener(LIVE_RECONNECTED_EVENT, flush)
    onScopeDispose(() => {
      window.removeEventListener('online', flush)
      window.removeEventListener(LIVE_RECONNECTED_EVENT, flush)
    })
    flush()
  }

  /** Bekannt ausgeschaltet? Solange die Einstellungen laden, entscheidet der Server. */
  const switchedOff = () => settings.data.value?.dictationSamplesEnabled === false

  return {
    switchedOff,
    keep(requests: readonly DictationSampleRequest[], delayMs = 0): void {
      const wanted = requests.filter((request) => request.flagged || !switchedOff())
      void outbox.add(wanted, delayMs).catch(() => undefined)
    },
    drop: (parseIds: readonly string[]) => void outbox.drop(parseIds),
    dropUnflagged: () => outbox.dropUnflagged(),
    dropAll: () => outbox.dropAll(),
  }
}
