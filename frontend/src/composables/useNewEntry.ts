import { shallowRef } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { isFocusProxy, primeKeyboard } from '@/composables/useKeyboardHandoff'
import { isWideLayout } from '@/composables/useMediaQuery'
import {
  entryRouteQuery,
  readLastKind,
  wantsKeyboard,
  writeLastKind,
  type EntryKind,
  type NewEntryContext,
} from '@/lib/new-entry'

/**
 * «Neu erfassen» — modulweit, wie `useProcurementDialogs`
 * (`docs/spec-erfassen.md`, 5.3).
 *
 * Ab `md` ist es ein Fenster: Jede Ansicht setzt nur diesen Zustand (über
 * «+ Neu»), gezeigt wird das Fenster einmal in der `AppShell`. Die Nummer
 * `id` dient dort als Schlüssel: jedes Öffnen beginnt frisch. Darunter
 * (Handy) ist es die Seite `/erfassen`; die Navigation dorthin gibt die
 * `AppShell` als Umgebung herein (`configureNewEntry`).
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
}

/** Was eine Ansicht als Vorgabe für den runden Knopf anmeldet. */
export interface EntryDefaults {
  kind: EntryKind | 'zuletzt'
  context: NewEntryContext
}

const request = shallowRef<NewEntryRequest | null>(null)
let counter = 0
let environment: NewEntryEnvironment | null = null
let defaults: (() => EntryDefaults) | null = null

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

/** Einmal in `AppShell.setup`; die Rückgabe meldet ab (Aushängen der Shell). */
export function configureNewEntry(env: NewEntryEnvironment): () => void {
  environment = env
  return () => {
    if (environment === env) environment = null
  }
}

/**
 * Öffnen, **synchron im Klick**: `'zuletzt'` nimmt die zuletzt genutzte Art
 * (Vorgabe Aufgabe). Nur Touch und eine Art mit Tastatur: der
 * Fokus-Stellvertreter (iOS öffnet die Tastatur nur im Tipp selbst). Breit
 * das Fenster, schmal die Seite.
 */
export function openNewEntry(kind: EntryKind | 'zuletzt', context: NewEntryContext = {}): void {
  const resolved = kind === 'zuletzt' ? readLastKind(newEntryStorage()) : kind
  const returnTo = activeElement()
  const wide = isWideLayout()
  if (!wide && !environment) return
  if (touchOnly() && wantsKeyboard(resolved, environment?.dictationHasCards() ?? false)) {
    primeKeyboard()
  }
  if (wide) {
    counter += 1
    request.value = { id: counter, kind: resolved, context: { ...context }, returnTo }
    return
  }
  environment?.navigate({ name: 'erfassen', query: entryRouteQuery(resolved, context) })
}

export function closeNewEntry(): void {
  request.value = null
}

/**
 * Nach einem angelegten Eintrag (bzw. beim Diktat: nach «Aufteilen»): diese
 * Art nimmt «zuletzt» das nächste Mal. Ein blosser Wechsel zählt nie.
 */
export function rememberKind(kind: EntryKind): void {
  writeLastKind(newEntryStorage(), kind)
}

/**
 * Die Vorgabe der Ansicht für den runden Knopf. Ein Getter, also beim Tipp
 * gelesen (Kalenderanker und Tag-Filter stimmen). Die Rückgabe meldet ab,
 * aber nur, wenn es noch die eigene Anmeldung ist.
 */
export function registerEntryDefaults(get: () => EntryDefaults): () => void {
  defaults = get
  return () => {
    if (defaults === get) defaults = null
  }
}

/** Runder Knopf: mit der angemeldeten Vorgabe, sonst `'zuletzt'` und `{}`. */
export function openFromDefaults(): void {
  const current = defaults?.() ?? { kind: 'zuletzt', context: {} }
  openNewEntry(current.kind, current.context)
}

export function useNewEntry() {
  return { request, openNewEntry, closeNewEntry }
}
