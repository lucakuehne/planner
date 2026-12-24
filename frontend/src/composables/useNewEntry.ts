import { shallowRef } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { isFocusProxy, primeKeyboard } from '@/composables/useKeyboardHandoff'
import { isWideLayout } from '@/composables/useMediaQuery'
import {
  entryRouteQuery,
  forgetLastKind,
  wantsKeyboard,
  type EntryKind,
  type NewEntryContext,
} from '@/lib/new-entry'

/**
 * «Neu erfassen» — modulweit, wie `useProcurementDialogs`
 * (`docs/spec-erfassen.md`, 5.3 und 20).
 *
 * Ab `md` ist es ein Fenster: Jede Ansicht setzt nur diesen Zustand (über
 * «+ Neu»), gezeigt wird das Fenster einmal in der `AppShell`. Die Nummer
 * `id` dient dort als Schlüssel: jedes Öffnen beginnt frisch. Darunter
 * (Handy) ist es die Seite `/erfassen`; die Navigation dorthin gibt die
 * `AppShell` als Umgebung herein (`configureNewEntry`).
 *
 * **Immer zuerst das Diktat** (seit 22.12.2026): «+ Neu» und der runde Knopf
 * öffnen das Diktat, die Formulare stehen unter «Manuell». Eine Art wird
 * nicht mehr gemerkt. Ein Einstieg, der gezielt ein Formular will, gibt die
 * Art mit (`openNewEntry('event', …)`); sie öffnet dann unter «Manuell».
 *
 * **Warum eine Umgebung statt `import { router }`:** Sonst lüde dieses Modul
 * `router/index.ts`, das `table.ts` lädt, das (lazy) `CaptureView` lädt, das
 * wieder dieses Modul braucht. Die Umgebung hält die Kette offen und macht
 * die Tests ohne Router möglich.
 */
export interface NewEntryRequest {
  id: number
  kind: EntryKind
  context: NewEntryContext
  /** Wohin der Fokus beim Schliessen des Fensters zurückgeht («+ Neu»). */
  returnTo: HTMLElement | null
}

export interface NewEntryEnvironment {
  /** Navigation zur Seite (die `AppShell` gibt `router.push` herein). */
  navigate(location: RouteLocationRaw): void
  /** Für `wantsKeyboard`. */
  dictationHasCards(): boolean
  /**
   * `false`, wenn das Diktat bekanntermassen nicht eingerichtet ist (dann
   * zeigt «Neu erfassen» gleich die Auswahl, und keine Tastatur soll
   * aufblitzen). Fehlt die Angabe oder ist der Stand unbekannt: `true`.
   */
  dictationAvailable?(): boolean
}

const request = shallowRef<NewEntryRequest | null>(null)
let counter = 0
let environment: NewEntryEnvironment | null = null
/** Der Kontext der Ansicht für den runden Knopf (Tag-Filter, Kalenderanker). */
let defaults: (() => NewEntryContext) | null = null

/**
 * `localStorage` oder `null`. Schon das Lesen der Eigenschaft wirft in
 * manchen privaten Fenstern, deshalb steht es im try/catch.
 */
export function newEntryStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

function matches(query: string): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(query).matches
  )
}

/** Nur Touch (wie `submitKeyModeOf`): kein feiner Zeiger irgendwo. */
function touchOnly(): boolean {
  return matches('(pointer: coarse)') && !matches('(any-pointer: fine)')
}

/** Das fokussierte Element (ohne `body` und ohne Stellvertreter), sonst `null`. */
function activeElement(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || active === document.body || isFocusProxy(active)) {
    return null
  }
  return active
}

/**
 * Einmal in `AppShell.setup`; die Rückgabe meldet ab (Aushängen der Shell).
 * Räumt dabei die frühere Erinnerung an die zuletzt genutzte Art weg.
 */
export function configureNewEntry(env: NewEntryEnvironment): () => void {
  environment = env
  forgetLastKind(newEntryStorage())
  return () => {
    if (environment === env) environment = null
  }
}

/**
 * Öffnen, **synchron im Klick**. Vorgabe ist das Diktat; eine Formular-Art
 * öffnet unter «Manuell» mit diesem Formular, `'manual'` mit der Auswahl.
 * Nur Touch und eine Art mit Tastatur: der Fokus-Stellvertreter (iOS öffnet
 * die Tastatur nur im Tipp selbst); das Diktat gehört seit 24.12.2026 nicht
 * mehr dazu (`wantsKeyboard`). Breit das Fenster, schmal die Seite.
 */
export function openNewEntry(kind: EntryKind = 'dictation', context: NewEntryContext = {}): void {
  const returnTo = activeElement()
  const wide = isWideLayout()
  if (!wide && !environment) return
  const shown =
    kind === 'dictation' && environment?.dictationAvailable?.() === false ? 'manual' : kind
  if (touchOnly() && wantsKeyboard(shown, environment?.dictationHasCards() ?? false)) {
    primeKeyboard()
  }
  if (wide) {
    counter += 1
    request.value = { id: counter, kind, context: { ...context }, returnTo }
    return
  }
  environment?.navigate({ name: 'erfassen', query: entryRouteQuery(kind, context) })
}

export function closeNewEntry(): void {
  request.value = null
}

/**
 * Der Kontext der Ansicht für den runden Knopf. Ein Getter, also beim Tipp
 * gelesen (Kalenderanker und Tag-Filter stimmen). Die Rückgabe meldet ab,
 * aber nur, wenn es noch die eigene Anmeldung ist.
 */
export function registerEntryDefaults(get: () => NewEntryContext): () => void {
  defaults = get
  return () => {
    if (defaults === get) defaults = null
  }
}

/** Runder Knopf: das Diktat, mit dem angemeldeten Kontext (sonst keinem). */
export function openFromDefaults(): void {
  openNewEntry('dictation', defaults?.() ?? {})
}

export function useNewEntry() {
  return { request, openNewEntry, closeNewEntry }
}
