import { realtimeEventSchema, sseHelloSchema } from '@planner/shared'
import { useQueryClient } from '@tanstack/vue-query'
import { onMounted, onUnmounted } from 'vue'
import { api, getLiveSessionId, setLiveSessionId } from '@/api/client'
import { fetchNotification } from '@/api/queries'
import { keysForEntity } from '@/api/queryKeys'
import { COMPLETENESS_ENTITY_TYPES_LIVE, refreshCompleteness } from '@/composables/useCompleteness'
import { showNotice } from '@/composables/useNotices'
import { offerReceived } from '@/composables/usePendingOffers'

/** Wird auf `window` ausgelöst, sobald die Live-Verbindung nach einem Abbruch wieder steht. */
export const LIVE_RECONNECTED_EVENT = 'planner:live-reconnected'

/** Wartezeiten vor dem Wiederverbinden — wachsend, damit ein Ausfall nicht hämmert. */
const BACKOFF_MS = [1_000, 2_000, 5_000, 15_000, 30_000]

/**
 * Die Live-Verbindung zum Server: hält alle offenen Ansichten auf Stand.
 *
 * Über den Strom kommen nur Zeiger („Aufgabe X geändert"); daraus werden
 * entwertete Abfragen, die sich über die normale Schnittstelle neu laden.
 *
 * **Natives `EventSource`, eigene Wiederverbindung.** `EventSource` liefert
 * im Fehlerfall keinen HTTP-Status — „bei 401 Token erneuern" lässt sich
 * damit gar nicht formulieren. Deshalb nach jedem Abbruch einmal ein
 * harmloser Aufruf über den `api`-Client (der erneuert bei Bedarf), dann neu
 * verbinden. Nach jeder Wiederverbindung wird alles neu geladen: ohne
 * Wiedergabepuffer auf dem Server ist jeder Abbruch eine mögliche Lücke.
 *
 * Aufgehängt in der `AppShell` — dem einzigen Ort mit app-weitem
 * Lebenszyklus unterhalb der Anmeldung. Abmelden hängt die Shell ab und
 * schliesst damit auch die Verbindung.
 */
export function useServerEvents(): void {
  const queryClient = useQueryClient()
  let source: EventSource | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let attempt = 0
  let stopped = false
  let everConnected = false

  function connect(): void {
    if (stopped) return
    source = new EventSource('/api/v1/stream', { withCredentials: true })

    source.addEventListener('hello', (message) => {
      const hello = sseHelloSchema.safeParse(parse(message))
      if (!hello.success) return
      attempt = 0
      setLiveSessionId(hello.data.sessionId)
      if (everConnected) {
        void queryClient.invalidateQueries()
        // Wieder Empfang: wer offline gesammelt hat (Haken im Ladenmodus),
        // schickt es jetzt nach — ohne dieses Modul kennen zu müssen.
        window.dispatchEvent(new Event(LIVE_RECONNECTED_EVENT))
      }
      everConnected = true
    })

    source.addEventListener('change', (message) => {
      const event = realtimeEventSchema.safeParse(parse(message))
      if (!event.success) return
      for (const key of keysForEntity(event.data.entity_type, event.data.entity_id)) {
        void queryClient.invalidateQueries({ queryKey: key })
      }
      // Die Zahl «Vervollständigen» gedrosselt (Entwurf Orte, 6.5).
      if (COMPLETENESS_ENTITY_TYPES_LIVE.has(event.data.entity_type)) {
        refreshCompleteness(queryClient)
      }
      // Ein Vorschlag, den der Server genau diesem Tab vorlegt.
      if (
        event.data.entity_type === 'PENDING_CONFIRMATION' &&
        event.data.op === 'offered' &&
        event.data.session_id &&
        event.data.session_id === getLiveSessionId()
      ) {
        offerReceived(event.data.entity_id)
      }
      // Eine neue Benachrichtigung — Erinnerung, Briefing oder Regel-Hinweis:
      // kurz einblenden. Der Zeiger kommt über den Strom, der Text über die
      // normale Schnittstelle; im Zentrum steht sie ohnehin.
      if (event.data.entity_type === 'NOTIFICATION' && event.data.op === 'created') {
        void fetchNotification(event.data.entity_id)
          .then((notification) => {
            // Klein steht, woher es kommt; gross, worum es geht.
            if (notification.kind === 'REMINDER') {
              showNotice(
                'Erinnerung',
                [notification.title, notification.body].filter(Boolean).join(' — '),
              )
            } else if (notification.kind === 'BRIEFING') {
              showNotice('Morgen-Briefing', notification.body ?? notification.title)
            } else {
              showNotice(notification.title, notification.body ?? '')
            }
          })
          .catch(() => undefined)
      }
    })

    source.addEventListener('resync', () => void queryClient.invalidateQueries())

    source.onerror = () => {
      source?.close()
      source = null
      setLiveSessionId(null)
      if (stopped) return
      const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]!
      attempt += 1
      timer = setTimeout(() => {
        // Löst über die Middleware des Clients die Token-Erneuerung aus —
        // oder das Abmelden, wenn die Sitzung wirklich verloren ist.
        void api
          .GET('/api/v1/auth/me')
          .catch(() => undefined)
          .finally(connect)
      }, delay)
    }
  }

  onMounted(connect)
  onUnmounted(() => {
    stopped = true
    if (timer) clearTimeout(timer)
    source?.close()
    source = null
    setLiveSessionId(null)
  })
}

function parse(message: Event): unknown {
  try {
    return JSON.parse((message as MessageEvent<string>).data)
  } catch {
    return null
  }
}
