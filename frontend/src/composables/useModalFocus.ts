import { onBeforeUnmount, watch, type Ref } from 'vue'
import {
  FOCUSABLE_SELECTOR,
  focusPosition,
  isSegmentedInput,
  MODAL_DIALOG_SELECTOR,
  nextTabMove,
  noticesInCycle,
  stackLayer,
  topOpenDialog,
  type FocusPosition,
  type TabMove,
} from '@/lib/focus-trap'
import { isFocusProxy } from '@/composables/useKeyboardHandoff'
import { lockScroll, unlockScroll } from '@/composables/useScrollLock'

/**
 * Fokus modaler Fenster, für alle Fenster der App gleich.
 *
 * - **Tab im Kreis:** Ein `keydown`-Griff am Dokument, solange irgendein
 *   Fenster offen ist. Er führt `Tab` und `Umschalt+Tab` (auch mit Option,
 *   dem Weg zu den Knöpfen in Safari) nur im **obersten** offenen modalen
 *   Fenster (`aria-modal="true"`; höchste Ebene, bei gleicher Ebene das letzte
 *   im DOM): gestapelte Fenster (Details über dem Diktat, Folge-Rahmen beim
 *   Besorgen, Serien-Rückfrage im Termin) fangen nur oben. Geschlossen
 *   gerenderte Fenster (`inert`, `aria-hidden`, unsichtbar, `open()` falsch)
 *   zählen nicht. Jeder Schritt wird selbst gesetzt (`nextTabMove`), weil
 *   Safari und Firefox auf macOS ab Werk nur Textfelder ansteuern; nur in
 *   Datums- und Zeitfeldern macht es der Browser (Tag, Monat, Jahr). Nie
 *   während einer Komposition (Eingabemethode).
 * - **Wächter:** Landet der Fokus nach einem Tab, den der Browser ausgeführt
 *   hat, oder beim Zurückkehren aus der Adressleiste doch ausserhalb des
 *   obersten Fensters, holt ein `focusin`-Griff ihn zurück (vorwärts aufs
 *   erste, rückwärts aufs letzte Element).
 * - **Fokus auf `body`** (Klick auf eine nicht fokussierbare Stelle; Safari
 *   und Firefox auf macOS fokussieren auch Knöpfe beim Klick nicht) oder noch
 *   in einem verdeckten Fenster darunter: Tab geht zum ersten, Umschalt+Tab
 *   zum letzten Element des obersten Fensters. Hat das Fenster gerade kein
 *   Tab-Ziel, geht der Fokus aufs Fenster selbst, nie in die Seite.
 * - **Meldungen** (`[data-notice-region]`, `z-[60]`): Liegen sie über dem
 *   Fenster, gehören ihre Knöpfe («Rückgängig») hinten zum Kreis.
 * - **Öffnen:** Steht der Fokus nicht schon im Fenster, geht er auf das Feld
 *   mit `autofocus` (nur mit Maus oder Trackpad, auf dem Telefon ginge sonst
 *   die Tastatur auf), sonst auf das Fenster selbst (`tabindex="-1"`). Ein
 *   Fenster, das selbst fokussiert (synchron im Tipp, wegen iOS), ruft vorher
 *   `rememberFocus()` auf.
 * - **Schliessen:** zurück, wo der Fokus vor dem Öffnen war (sonst
 *   `returnFallback`, sonst das Fenster darunter), aber nur, wenn er im
 *   Fenster stand oder verloren ging; ein inzwischen geöffnetes anderes
 *   Fenster behält ihn.
 * - **Scroll-Sperre** (`docs/spec-erfassen.md`, 10): Jedes offene Fenster
 *   sperrt das Scrollen der Seite dahinter (gezählt, `useScrollLock`); unter
 *   `md` steht `body` fest, damit iOS die Seite beim Fokussieren eines Felds
 *   nicht verschiebt. Beim Schliessen kommt die Position zurück. Fenster mit
 *   `open: () => false` (eingebettete Formulare) sperren nicht.
 * - **Fokus-Stellvertreter** (`useKeyboardHandoff`) gilt als «nichts
 *   fokussiert»: Er wird nie zum Rückkehrziel.
 *
 * Escape bleibt Sache der Fenster; dieser Baustein ändert daran nichts.
 * Die reine Logik steht in `lib/focus-trap.ts`.
 */
export interface ModalFocusOptions {
  /** Offen, solange das Element gerendert ist und dies gilt (Standard: immer). */
  open?: () => boolean
  /** Fokus beim Öffnen; `null`: das Fenster selbst. `false`: macht das Fenster selbst. */
  initialFocus?: false | ((root: HTMLElement) => HTMLElement | null)
  /**
   * `false` (oder eine Funktion, die beim Schliessen `false` liefert): Der
   * Fokus wird nicht zurückgegeben, etwa weil das Fenster es selbst tut.
   */
  returnFocus?: boolean | (() => boolean)
  /** Wohin beim Schliessen, wenn vorher nichts fokussiert war oder es fehlt. */
  returnFallback?: () => HTMLElement | null
  /**
   * `false`: keine Scroll-Sperre (`docs/spec-erfassen.md`, 10). Für
   * Rückfragen, die nicht modal sind und die Seite darunter bedienbar lassen
   * (Ladenmodus «Einkauf abschliessen»). Standard: sperren.
   */
  lockScroll?: boolean
}

/**
 * Die Fenster, die diesen Baustein benutzen, mit ihrer Prüfung auf «offen»;
 * nur sie fangen Tab. Die Prüfung gilt im Augenblick des Ereignisses: Ein
 * Fenster, das beim Schliessen gerendert bleibt, kann den Fokus synchron
 * zurückgeben, bevor `inert` gerendert und das Fenster abgemeldet ist.
 */
const registered = new Map<HTMLElement, () => boolean>()

function layerOf(element: Element): number {
  const chain: string[] = []
  for (let node: Element | null = element; node; node = node.parentElement) {
    chain.push(getComputedStyle(node).zIndex)
  }
  return stackLayer(chain)
}

/** Das oberste offene modale Fenster, oder `null`. */
export function topModalDialog(): HTMLElement | null {
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>(MODAL_DIALOG_SELECTOR))
  return topOpenDialog(dialogs, layerOf)
}

/** Das oberste Fenster, wenn es diesen Baustein benutzt und offen ist. */
function trappingDialog(): HTMLElement | null {
  const top = topModalDialog()
  if (!top) return null
  const isOpen = registered.get(top)
  return isOpen?.() ? top : null
}

/** Sichtbar, nicht deaktiviert, nicht in `inert`: lässt sich fokussieren. */
function canFocus(element: HTMLElement): boolean {
  if (!element.isConnected || element.matches(':disabled') || element.closest('[inert]')) {
    return false
  }
  if (element.getClientRects().length === 0) return false
  return typeof element.checkVisibility === 'function'
    ? element.checkVisibility({ visibilityProperty: true })
    : true
}

/** Per Tab erreichbar (ohne `tabindex="-1"`). */
function isTabbable(element: HTMLElement): boolean {
  return element.tabIndex >= 0 && canFocus(element)
}

function tabbablesIn(root: ParentNode, selector: string): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(isTabbable)
}

interface Cycle {
  /** Die Elemente des Fensters, in DOM-Reihenfolge. */
  own: HTMLElement[]
  /** Die Knöpfe der Meldungen, wenn sie über dem Fenster liegen. */
  notices: HTMLElement[]
  /** Beides zusammen, der ganze Kreis. */
  items: HTMLElement[]
}

function cycleOf(top: HTMLElement): Cycle {
  const own = tabbablesIn(top, FOCUSABLE_SELECTOR)
  const region = document.querySelector<HTMLElement>('[data-notice-region]')
  const notices =
    region && noticesInCycle(layerOf(region), layerOf(top)) ? tabbablesIn(region, 'button') : []
  return { own, notices, items: [...own, ...notices] }
}

function positionOf(active: Element | null, top: HTMLElement, cycle: Cycle): FocusPosition {
  const element = active instanceof HTMLElement ? active : null
  const index = element ? cycle.items.indexOf(element) : -1
  const inside = element !== null && top.contains(element)
  const before = inside
    ? cycle.own.filter(
        (item) => (element.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_PRECEDING) !== 0,
      ).length
    : 0
  return focusPosition({ index, inside, before })
}

function focusDialog(top: HTMLElement): void {
  if (!top.hasAttribute('tabindex')) top.tabIndex = -1
  top.focus({ preventScroll: true })
}

function apply(move: TabMove, top: HTMLElement, cycle: Cycle): void {
  if (move.kind === 'ROOT') focusDialog(top)
  else if (move.kind === 'FOCUS') cycle.items[move.index]?.focus()
}

/**
 * Richtung eines Tabs, den gerade der Browser ausführt (`true`: rückwärts),
 * bis zum Ende dieser Aufgabe; sonst `null`.
 */
let pendingTab: boolean | null = null
/** Das Fenster hat den Fokus abgegeben (Adressleiste, anderes Programm). */
let leftWindow = false

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Tab' || event.defaultPrevented || event.isComposing) return
  // Option+Tab ist in Safari der Weg zu Knöpfen und Links; es bleibt gefangen.
  if (event.ctrlKey || event.metaKey) return
  const top = trappingDialog()
  if (!top) return
  const cycle = cycleOf(top)
  const active = document.activeElement
  const nativeSteps = active instanceof HTMLInputElement && isSegmentedInput(active.type)
  const move = nextTabMove(
    positionOf(active, top, cycle),
    [cycle.own.length, cycle.notices.length],
    event.shiftKey,
    nativeSteps,
  )
  if (move.kind === 'BROWSER') {
    pendingTab = event.shiftKey
    setTimeout(() => {
      pendingTab = null
    }, 0)
    return
  }
  event.preventDefault()
  apply(move, top, cycle)
}

/**
 * Der Wächter: nur nach einem Tab des Browsers oder beim Zurückkehren ins
 * Fenster. Fokus, den die App selbst setzt (Öffnen, Schliessen), bleibt frei.
 */
function onDocumentFocusIn(event: FocusEvent): void {
  const backwards = pendingTab ?? (leftWindow ? false : null)
  leftWindow = false
  if (backwards === null) return
  const top = trappingDialog()
  const target = event.target
  if (!top || !(target instanceof HTMLElement) || top.contains(target)) return
  const cycle = cycleOf(top)
  if (cycle.notices.includes(target)) return
  const move = nextTabMove({ kind: 'OUTSIDE' }, [cycle.own.length, cycle.notices.length], backwards)
  apply(move, top, cycle)
}

function onWindowBlur(): void {
  leftWindow = true
}

function register(root: HTMLElement, isOpen: () => boolean): void {
  if (registered.size === 0) {
    document.addEventListener('keydown', onDocumentKeydown)
    document.addEventListener('focusin', onDocumentFocusIn, true)
    window.addEventListener('blur', onWindowBlur)
  }
  registered.set(root, isOpen)
}

function unregister(root: HTMLElement): void {
  if (!registered.delete(root) || registered.size > 0) return
  document.removeEventListener('keydown', onDocumentKeydown)
  document.removeEventListener('focusin', onDocumentFocusIn, true)
  window.removeEventListener('blur', onWindowBlur)
  pendingTab = null
  leftWindow = false
}

/** Das fokussierte Element ausserhalb des Fensters, sonst `null` (auch `body`). */
function focusOutside(root: HTMLElement | null): HTMLElement | null {
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || active === document.body || isFocusProxy(active)) {
    return null
  }
  return root?.contains(active) ? null : active
}

/** Mit Maus oder Trackpad; auf Touch-Geräten öffnete ein Feld die Tastatur. */
export function finePointer(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches
}

/** Das Feld mit `autofocus`, nur mit Maus oder Trackpad (Standard beim Öffnen). */
export function autofocusField(root: HTMLElement): HTMLElement | null {
  if (!finePointer()) return null
  const field = root.querySelector<HTMLElement>('[autofocus]')
  return field && canFocus(field) ? field : null
}

export function useModalFocus(root: Ref<HTMLElement | null>, options: ModalFocusOptions = {}) {
  let current: HTMLElement | null = null
  /** Diese Instanz hält gerade eine Scroll-Sperre. */
  let locked = false
  let returnTarget: HTMLElement | null = null
  /** `undefined`: nichts vorgemerkt. */
  let remembered: HTMLElement | null | undefined

  const isOpen = (): boolean => options.open?.() ?? true

  /** Vor einem eigenen, synchronen Fokus beim Öffnen aufrufen. */
  function rememberFocus(): void {
    remembered = focusOutside(root.value)
  }

  function activate(element: HTMLElement): void {
    current = element
    register(element, isOpen)
    if (options.lockScroll !== false) {
      lockScroll()
      locked = true
    }
    returnTarget = remembered !== undefined ? remembered : focusOutside(element)
    remembered = undefined
    if (options.initialFocus === false) return
    if (element.contains(document.activeElement)) return
    // Liegt schon ein anderes Fenster darüber, behält es den Fokus.
    const top = topModalDialog()
    if (top && top !== element) return
    const target = options.initialFocus ? options.initialFocus(element) : autofocusField(element)
    if (target) target.focus()
    else focusDialog(element)
  }

  function deactivate(): void {
    const element = current
    if (!element) return
    current = null
    unregister(element)
    if (locked) {
      locked = false
      unlockScroll()
    }
    const target = returnTarget
    returnTarget = null
    const wanted =
      typeof options.returnFocus === 'function' ? options.returnFocus() : options.returnFocus
    if (wanted === false) return
    const active = document.activeElement
    const lost =
      !active || active === document.body || isFocusProxy(active) || element.contains(active)
    if (!lost) return
    const destination = [target, options.returnFallback?.() ?? null].find(
      (candidate): candidate is HTMLElement => candidate !== null && canFocus(candidate),
    )
    if (destination) {
      destination.focus()
      return
    }
    // Das Ziel ist gerade deaktiviert («Speichern» lädt): ins Fenster darunter.
    const below = trappingDialog()
    if (below && below !== element) focusDialog(below)
  }

  watch(
    () => (root.value && isOpen() ? root.value : null),
    (element) => {
      if (element === current) return
      deactivate()
      if (element) activate(element)
    },
    { flush: 'post' },
  )
  onBeforeUnmount(deactivate)

  return { rememberFocus }
}
