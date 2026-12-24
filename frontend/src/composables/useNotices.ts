import { ref } from 'vue'

/** Ein Knopf im Hinweis, etwa «Rückgängig». */
export interface NoticeAction {
  label: string
  run: () => void | Promise<void>
}

/** Ein Hinweis, der kurz eingeblendet wird. */
export interface Notice {
  id: number
  title: string
  body: string
  /** Höchstens ein Knopf; nach dem Klick schliesst der Hinweis. */
  action?: NoticeAction
}

const notices = ref<Notice[]>([])
let counter = 0

/** Wie lange ein Hinweis stehen bleibt, bevor er von selbst geht. */
export const LIFETIME_MS = 10_000
/**
 * Mit Knopf («Rückgängig») länger: wer erst lesen und dann entscheiden
 * will, braucht Zeit — etwa nach «N übernehmen» auf dem Handy, das die
 * Seite schliesst.
 */
export const ACTION_LIFETIME_MS = 30_000

const timers = new Map<number, ReturnType<typeof setTimeout>>()
const lifetimes = new Map<number, number>()

function schedule(id: number): void {
  const ms = lifetimes.get(id)
  if (ms === undefined) return
  clearTimeout(timers.get(id))
  timers.set(
    id,
    setTimeout(() => dismissNotice(id), ms),
  )
}

/**
 * Kurze Einblendungen — Erinnerungen, Briefing, Hinweise aus Regeln, aber
 * auch Bestätigungen wie „Aufgabe angelegt".
 *
 * **Nichts wird versendet** — kein E-Mail, kein Push. Was eine Benachrichtigung
 * ist, steht ausserdem dauerhaft im Benachrichtigungszentrum; wer die
 * Einblendung verpasst, findet sie dort.
 *
 * Liefert die Kennung für `dismissNotice`, falls der Hinweis vorher ungültig wird.
 */
export function showNotice(title: string, body: string, action?: NoticeAction): number {
  counter += 1
  const id = counter
  notices.value = [...notices.value, action ? { id, title, body, action } : { id, title, body }]
  lifetimes.set(id, action ? ACTION_LIFETIME_MS : LIFETIME_MS)
  schedule(id)
  return id
}

/**
 * Solange Maus oder Fokus auf dem Hinweis liegen, geht er nicht von selbst
 * (`holdNotice`); danach läuft die volle Zeit neu (`releaseNotice`).
 */
export function holdNotice(id: number): void {
  clearTimeout(timers.get(id))
  timers.delete(id)
}

export function releaseNotice(id: number): void {
  if (!notices.value.some((notice) => notice.id === id)) return
  schedule(id)
}

/**
 * Führt den Knopf eines Hinweises aus und schliesst ihn.
 *
 * Erst schliessen, dann ausführen: ein zweiter Klick während einer langsamen
 * Anfrage soll nicht zweimal «Rückgängig» schicken.
 */
export async function runNoticeAction(notice: Notice): Promise<void> {
  if (!notice.action) return
  dismissNotice(notice.id)
  try {
    await notice.action.run()
  } catch (cause) {
    /*
     * Der Hinweis ist schon weg — ohne neuen Hinweis sähe man nicht, dass
     * etwa «Rückgängig» gescheitert ist (keine Rechte, Konflikt, kein Netz).
     * Eine Meldung des Servers (ApiError, am Namen erkannt wie in
     * `useItemTicks`) zeigt den Grund; alles andere bleibt allgemein.
     */
    const message =
      cause instanceof Error && cause.name === 'ApiError' && cause.message
        ? cause.message
        : notice.action.label === 'Rückgängig'
          ? 'Das liess sich nicht rückgängig machen.'
          : 'Das hat nicht geklappt.'
    showNotice(notice.title, message)
  }
}

export function dismissNotice(id: number): void {
  clearTimeout(timers.get(id))
  timers.delete(id)
  lifetimes.delete(id)
  notices.value = notices.value.filter((notice) => notice.id !== id)
}

export function useNotices() {
  return {
    notices,
    dismiss: dismissNotice,
    runAction: runNoticeAction,
    hold: holdNotice,
    release: releaseNotice,
  }
}
