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
const LIFETIME_MS = 10_000

/**
 * Kurze Einblendungen — Erinnerungen, Briefing, Hinweise aus Regeln, aber
 * auch Bestätigungen wie „Aufgabe angelegt".
 *
 * **Nichts wird versendet** — kein E-Mail, kein Push. Was eine Benachrichtigung
 * ist, steht ausserdem dauerhaft im Benachrichtigungszentrum; wer die
 * Einblendung verpasst, findet sie dort.
 */
export function showNotice(title: string, body: string, action?: NoticeAction): void {
  counter += 1
  const id = counter
  notices.value = [...notices.value, action ? { id, title, body, action } : { id, title, body }]
  setTimeout(() => dismissNotice(id), LIFETIME_MS)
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
  notices.value = notices.value.filter((notice) => notice.id !== id)
}

export function useNotices() {
  return { notices, dismiss: dismissNotice, runAction: runNoticeAction }
}
