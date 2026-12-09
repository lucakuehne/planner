/**
 * Fokus-Stellvertreter für die Bildschirmtastatur
 * (`docs/spec-erfassen.md`, 11.2).
 *
 * iOS öffnet die Bildschirmtastatur nur, wenn ein Feld **im selben Tipp**
 * fokussiert wird. Die Seite `/erfassen` und das Fenster «Neu erfassen»
 * hängen aber erst nach dem Tipp ein. Deshalb fokussiert der Tipp synchron
 * ein unsichtbares Textfeld (iOS öffnet die Tastatur), und sobald das echte
 * Feld steht, wandert der Fokus dorthin; beim Übergang von Feld zu Feld
 * lässt iOS die Tastatur offen.
 *
 * Nicht vertraglich zugesichert (WebKit könnte es ändern) und im
 * Desktop-Browser nicht prüfbar. Macht es Ärger, wird nur `primeKeyboard`
 * abgeschaltet (`HANDOFF_ENABLED`); dann tippt man auf der Seite ins Feld,
 * und die Tastatur geht auf. Android braucht den Stellvertreter nicht, er
 * schadet dort aber nicht.
 */

/** Der Schalter für den Rückfall. */
const HANDOFF_ENABLED = true

/** So lange wartet der Stellvertreter höchstens auf `claimKeyboard`. */
const SAFETY_MS = 1_500

let proxy: HTMLInputElement | null = null
let timer: ReturnType<typeof setTimeout> | null = null

function proxyElement(): HTMLInputElement {
  if (proxy?.isConnected) return proxy
  const input = document.createElement('input')
  input.type = 'text'
  input.setAttribute('data-focus-proxy', '')
  input.setAttribute('aria-label', 'Neu erfassen')
  input.setAttribute('autocomplete', 'off')
  input.setAttribute('autocorrect', 'off')
  input.setAttribute('autocapitalize', 'off')
  input.setAttribute('spellcheck', 'false')
  input.tabIndex = -1
  // Nicht `readonly`, nicht `display: none`: dann öffnet iOS nichts.
  // Unter 16 px Schrift zoomt iOS beim Fokussieren hinein.
  Object.assign(input.style, {
    position: 'fixed',
    top: '0',
    left: '0',
    width: '1px',
    height: '1px',
    opacity: '0',
    fontSize: '16px',
    border: '0',
    padding: '0',
    pointerEvents: 'none',
  })
  document.body.appendChild(input)
  proxy = input
  return input
}

function clearTimer(): void {
  if (timer !== null) clearTimeout(timer)
  timer = null
}

function release(): void {
  clearTimer()
  if (!proxy) return
  proxy.value = ''
  if (document.activeElement === proxy) proxy.blur()
}

/** Ist das Element der Stellvertreter? */
export function isFocusProxy(element: Element | null): boolean {
  return element instanceof HTMLElement && element.hasAttribute('data-focus-proxy')
}

/** Im Tipp, synchron: den Stellvertreter fokussieren; iOS öffnet die Tastatur. */
export function primeKeyboard(): void {
  if (!HANDOFF_ENABLED || typeof document === 'undefined') return
  const input = proxyElement()
  input.value = ''
  input.focus({ preventScroll: true })
  clearTimer()
  // Sicherheitsnetz: Lud die Seite nicht, gibt der Stellvertreter den Fokus frei.
  timer = setTimeout(release, SAFETY_MS)
}

/** Hält der Stellvertreter gerade den Fokus? */
export function keyboardPrimed(): boolean {
  return typeof document !== 'undefined' && proxy !== null && document.activeElement === proxy
}

/**
 * Fokus vom Stellvertreter ins echte Feld (ohne Scrollen); `null` gibt ihn
 * frei. Schon Getipptes (sehr schnelle Finger) kommt vorne ins Zielfeld,
 * aber nur, wenn dieses leer ist.
 */
export function claimKeyboard(target: HTMLElement | null): void {
  clearTimer()
  if (!proxy) {
    target?.focus({ preventScroll: true })
    return
  }
  const typed = proxy.value
  proxy.value = ''
  if (!target) {
    release()
    return
  }
  target.focus({ preventScroll: true })
  if (
    typed &&
    (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
    target.value === ''
  ) {
    target.value = typed
    target.dispatchEvent(new Event('input', { bubbles: true }))
  }
}
