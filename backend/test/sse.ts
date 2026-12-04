import type { TestUser } from './fixtures'
import type { ApiHarness } from './harness'

/** Ein empfangenes Ereignis des Live-Stroms. */
export interface SseEvent {
  id?: string
  event: string
  data: unknown
}

/** Eine offene Verbindung zu `GET /stream`, mitgelesen im Hintergrund. */
export interface Strom {
  status: number
  contentType: string | null
  events: SseEvent[]
  raw: () => string
  waitFor: (predicate: (event: SseEvent) => boolean, timeoutMs?: number) => Promise<SseEvent>
  close: () => void
}

const offen: Array<() => void> = []

/** Schliesst alle offenen Ströme — zwischen Tests aufrufen. */
export function alleStroemeSchliessen(): void {
  for (const close of offen.splice(0)) close()
}

function cookieHeader(user: TestUser): string {
  return user.client.cookieNames.map((name) => `${name}=${user.client.cookie(name)}`).join('; ')
}

/** Öffnet den Strom als dieser Benutzer — oder ohne Anmeldung (`null`). */
export async function strom(
  harness: ApiHarness,
  user: TestUser | null,
  headers: Record<string, string> = {},
): Promise<Strom> {
  const controller = new AbortController()
  const response = await fetch(`${harness.baseUrl}/stream`, {
    headers: {
      Origin: 'http://localhost:5173',
      ...(user ? { Cookie: cookieHeader(user) } : {}),
      ...headers,
    },
    signal: controller.signal,
  })
  const events: SseEvent[] = []
  let text = ''
  let buffer = ''
  const waiters: Array<() => void> = []

  if (response.ok && response.body) {
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    void (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) return
          const chunk = decoder.decode(value, { stream: true })
          text += chunk
          buffer += chunk
          let index: number
          while ((index = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, index)
            buffer = buffer.slice(index + 2)
            const lines = block.split('\n')
            const event = lines.find((l) => l.startsWith('event: '))?.slice(7)
            const data = lines.find((l) => l.startsWith('data: '))?.slice(6)
            const id = lines.find((l) => l.startsWith('id: '))?.slice(4)
            if (event && data !== undefined) {
              events.push({ event, data: JSON.parse(data), ...(id ? { id } : {}) })
              for (const wake of waiters.splice(0)) wake()
            }
          }
        }
      } catch {
        // abgebrochen
      }
    })()
  }

  const close = () => controller.abort()
  offen.push(close)
  return {
    status: response.status,
    contentType: response.headers.get('content-type'),
    events,
    raw: () => text,
    close,
    waitFor(predicate, timeoutMs = 3_000) {
      return new Promise((resolve, reject) => {
        const check = () => {
          const found = events.find(predicate)
          if (found) {
            clearTimeout(timer)
            resolve(found)
            return true
          }
          return false
        }
        const timer = setTimeout(
          () => reject(new Error('Kein passendes Ereignis eingetroffen.')),
          timeoutMs,
        )
        const wait = () => {
          if (!check()) waiters.push(wait)
        }
        wait()
      })
    },
  }
}

/** Die Sitzungs-Id aus dem `hello` eines Stroms. */
export async function sitzungVon(s: Strom): Promise<string> {
  const hello = await s.waitFor((event) => event.event === 'hello')
  return (hello.data as { sessionId: string }).sessionId
}

/** Wartet kurz und liefert, was bis dahin Passendes kam. */
export async function nachKurzemWarten(
  s: Strom,
  predicate: (event: SseEvent) => boolean,
  ms = 600,
): Promise<SseEvent[]> {
  await new Promise((resolve) => setTimeout(resolve, ms))
  return s.events.filter(predicate)
}
