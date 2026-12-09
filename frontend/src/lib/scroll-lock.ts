/**
 * Scroll-Sperre für Fenster (`docs/spec-erfassen.md`, 10).
 *
 * Solange ein Fenster offen ist, soll die Seite dahinter stillstehen. Auf
 * dem Telefon reicht dafür kein `overflow: hidden`: iOS schiebt die Seite
 * beim Fokussieren eines Felds im Fenster trotzdem, damit das Feld über der
 * Tastatur steht, und beim Schliessen bleibt sie verschoben («der
 * Hintergrund rutscht hoch»). Deshalb zwei Wege:
 *
 * - **FIXED** (schmal, unter `md`, und auf jedem Touch-Gerät, also auch
 *   iPhone quer und iPad): `body` wird fest gesetzt und um die Scrollhöhe
 *   nach oben versetzt; beim Freigeben kommt die Position zurück. `body`
 *   bekommt bewusst kein `overflow: hidden`: Neben `html { overflow: hidden }`
 *   würde `body` sonst selbst zum Scroll-Container, so hoch wie der ganze
 *   Inhalt, und alles mit `sticky` (Telefon-Kopfzeile, Kopf und Leiste der
 *   Seite `/erfassen`) fiele hinter dem Hintergrund an seine natürliche Stelle.
 * - **OVERFLOW** (breit mit Maus oder Trackpad): nur `overflow: hidden` an `html`, dazu
 *   rechts so viel Abstand wie die Bildlaufleiste breit war, damit nichts
 *   seitlich springt. Kein `position: fixed`: Die klebende Seitenleiste
 *   sprünge sonst hinter dem Hintergrund um die Scrollhöhe nach oben.
 *
 * Gezählt: Nur die erste Sperre setzt Stile, nur die letzte Freigabe setzt
 * sie zurück (verschachtelte Fenster); ein überzähliges `unlock()` tut
 * nichts. Zurückgesetzt werden genau die Inline-Stile von vorher.
 *
 * Reine Logik ohne DOM: die Umgebung kommt herein (`useScrollLock.ts`), die
 * Tests bauen sie nach.
 */

export type ScrollLockMode = 'FIXED' | 'OVERFLOW'

/**
 * Schmal oder Touch → FIXED, sonst OVERFLOW. Auf Touch-Geräten reicht
 * `overflow: hidden` in keiner Breite: iOS schiebt den Hintergrund beim
 * Fokussieren eines Felds trotzdem.
 */
export function scrollLockMode(wide: boolean, coarse = false): ScrollLockMode {
  return wide && !coarse ? 'OVERFLOW' : 'FIXED'
}

/** Die Stil-Eigenschaften, die die Sperre setzt. */
export type ScrollLockStyleKey =
  | 'position'
  | 'top'
  | 'left'
  | 'right'
  | 'width'
  | 'overflow'
  | 'overscrollBehavior'
  | 'paddingRight'

export type CSSStyleDeclarationLike = Pick<CSSStyleDeclaration, ScrollLockStyleKey>

export interface ScrollLockEnv {
  html: { style: CSSStyleDeclarationLike }
  body: { style: CSSStyleDeclarationLike }
  scrollX(): number
  scrollY(): number
  scrollTo(x: number, y: number): void
  /** `innerWidth − documentElement.clientWidth`. */
  scrollbarWidth(): number
  /**
   * Die Seite, auf der gesperrt wurde. Hat sie sich bis zum Freigeben
   * geändert, wird nicht zurückgescrollt: Der Router setzt die neue Seite
   * selbst. (Nur der Pfad: Eine Abfrage wie `?karte=` derselben Seite ist kein
   * Seitenwechsel.)
   */
  location(): string
}

type Saved = Partial<Record<ScrollLockStyleKey, string>>

const HTML_KEYS: ScrollLockStyleKey[] = ['overflow', 'overscrollBehavior']
const BODY_KEYS: ScrollLockStyleKey[] = [
  'position',
  'top',
  'left',
  'right',
  'width',
  'paddingRight',
]

function save(style: CSSStyleDeclarationLike, keys: ScrollLockStyleKey[]): Saved {
  const saved: Saved = {}
  for (const key of keys) saved[key] = style[key]
  return saved
}

function restore(style: CSSStyleDeclarationLike, saved: Saved): void {
  for (const [key, value] of Object.entries(saved) as Array<[ScrollLockStyleKey, string]>) {
    style[key] = value
  }
}

export function createScrollLock(
  env: ScrollLockEnv,
  mode: () => ScrollLockMode,
): {
  lock(): void
  unlock(): void
  suspend(): void
  resume(): void
  depth(): number
} {
  let depth = 0
  let state: {
    mode: ScrollLockMode
    html: Saved
    body: Saved
    x: number
    y: number
    location: string
  } | null = null

  function lock(): void {
    depth += 1
    if (depth > 1) return
    apply()
  }

  function apply(): void {
    const current = mode()
    const x = env.scrollX()
    const y = env.scrollY()
    state = {
      mode: current,
      html: save(env.html.style, HTML_KEYS),
      body: save(env.body.style, BODY_KEYS),
      x,
      y,
      location: env.location(),
    }
    if (current === 'FIXED') {
      const body = env.body.style
      body.position = 'fixed'
      body.top = `${-y}px`
      body.left = '0'
      body.right = '0'
      body.width = '100%'
      env.html.style.overflow = 'hidden'
      env.html.style.overscrollBehavior = 'none'
      return
    }
    const scrollbar = env.scrollbarWidth()
    env.html.style.overflow = 'hidden'
    if (scrollbar > 0) env.body.style.paddingRight = `${scrollbar}px`
  }

  function unlock(): void {
    if (depth === 0) return
    depth -= 1
    if (depth > 0 || !state) return
    const saved = state
    state = null
    restore(env.html.style, saved.html)
    restore(env.body.style, saved.body)
    if (saved.mode === 'FIXED' && env.location() === saved.location) {
      env.scrollTo(saved.x, saved.y)
    }
  }

  /**
   * Vor einem Seitenwechsel bei offenem Fenster (`router.beforeEach`): Stile
   * zurücksetzen und die Position der alten Seite wiederherstellen, den
   * Zähler aber behalten. Sonst merkte sich der Router für die alte Seite die
   * Position 0 (unter FIXED ist `scrollY` 0), und sein `scrollTo` für die neue
   * Seite liefe in einem festen `body` ins Leere. Die spätere Freigabe des
   * Fensters zählt nur noch herunter.
   */
  function suspend(): void {
    if (!state) return
    const saved = state
    state = null
    restore(env.html.style, saved.html)
    restore(env.body.style, saved.body)
    if (saved.mode === 'FIXED') env.scrollTo(saved.x, saved.y)
  }

  /** Der Seitenwechsel wurde abgebrochen: Ist noch ein Fenster offen, wieder sperren. */
  function resume(): void {
    if (depth === 0 || state) return
    apply()
  }

  return { lock, unlock, suspend, resume, depth: () => depth }
}
