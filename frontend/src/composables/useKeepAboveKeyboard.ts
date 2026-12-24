import { onBeforeUnmount, onMounted, type Ref } from 'vue'
import { keyboardLikelyUp } from '@/composables/useKeyboardInset'

/**
 * Hält Knöpfe unter einem Textfeld über der Bildschirmtastatur
 * (`docs/spec-erfassen.md`, 21; 24.12.2026).
 *
 * Tippt man auf dem iPhone in ein Feld, geht die Tastatur auf, und iOS
 * schiebt nur das Feld (genauer: die Schreibmarke) in den sichtbaren
 * Ausschnitt. Mikrofon, «Aufteilen» oder «Senden» direkt darunter blieben
 * hinter der Tastatur. Solange der Fokus im Feld ist und die Tastatur offen,
 * rollt dieser Baustein die Seite (oder den nächsten scrollenden Vorfahren)
 * so weit, dass `target` ganz über der Tastatur steht; klebende Leisten mit
 * `data-keyboard-footer` (die Leiste «n übernehmen» der Prüfliste) zählen
 * als verdeckt.
 *
 * Gerollt wird nur beim Fokussieren und wenn sich die Tastatur ändert
 * (`resize`), nie beim eigenen Scrollen: Wer bewusst nach oben rollt, wird
 * nicht zurückgezogen.
 *
 * Nur mit `visualViewport` (iOS, Android); am Computer gibt es keine
 * Bildschirmtastatur, dann tut er nichts.
 */

/** Abstand zwischen Knöpfen und Tastatur (bzw. Leiste). */
const MARGIN_PX = 8

/**
 * Wie weit `target` (Unterkante im Fenster, `getBoundingClientRect`) unter
 * den sichtbaren Ausschnitt ragt, abzüglich verdeckter Höhe unten; 0, wenn
 * es ganz sichtbar ist. Rein, für Tests.
 */
export function keyboardOverlap(
  targetBottom: number,
  viewport: { offsetTop: number; height: number },
  covered = 0,
  margin = MARGIN_PX,
): number {
  const visibleBottom = viewport.offsetTop + viewport.height - covered
  return Math.max(0, Math.ceil(targetBottom + margin - visibleBottom))
}

/** Höhe der sichtbaren klebenden Leisten, die unten über der Tastatur stehen. */
function coveredHeight(target: HTMLElement): number {
  let height = 0
  for (const footer of document.querySelectorAll<HTMLElement>('[data-keyboard-footer]')) {
    if (footer.contains(target) || footer.getClientRects().length === 0) continue
    height = Math.max(height, footer.getBoundingClientRect().height)
  }
  return height
}

function scrollParent(element: HTMLElement): HTMLElement | null {
  let node = element.parentElement
  while (node && node !== document.body) {
    const style = getComputedStyle(node)
    if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) return node
    node = node.parentElement
  }
  return null
}

/**
 * Teilt einen Überhang auf: was der scrollende Vorfahre noch rollen kann
 * (`room`), übernimmt er, der Rest geht an die Seite. Steht sein Inhalt
 * schon am Ende, bliebe sonst nichts übrig. Rein, für Tests.
 */
export function splitOverlap(overlap: number, room: number): { parent: number; page: number } {
  const parent = Math.max(0, Math.min(overlap, Math.floor(room)))
  return { parent, page: overlap - parent }
}

export function useKeepAboveKeyboard(
  field: Ref<HTMLElement | null>,
  target: Ref<HTMLElement | null>,
  options: {
    /**
     * Gerade nicht rollen, etwa wenn die Knöpfe ohnehin über der Tastatur
     * kleben (Seite `/erfassen`): sonst rückte jeder Fokus und jede Änderung
     * der Tastatur den Text um den Abstand weiter.
     */
    skip?: () => boolean
  } = {},
): void {
  let frame: number | null = null

  function check(): void {
    frame = null
    const viewport = window.visualViewport
    const el = target.value
    const input = field.value
    if (!viewport || !el || !input || document.activeElement !== input) return
    if (options.skip?.()) return
    const inset = window.innerHeight - viewport.height - viewport.offsetTop
    if (!keyboardLikelyUp(inset)) return
    const overlap = keyboardOverlap(el.getBoundingClientRect().bottom, viewport, coveredHeight(el))
    if (overlap <= 0) return
    const parent = scrollParent(el)
    const room = parent ? parent.scrollHeight - parent.clientHeight - parent.scrollTop : 0
    const split = splitOverlap(overlap, room)
    if (parent && split.parent > 0) parent.scrollTop += split.parent
    if (split.page > 0) window.scrollBy({ top: split.page })
  }

  function schedule(): void {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = requestAnimationFrame(check)
  }

  /** Die Tastatur fährt animiert hoch: nach dem Fokus noch einmal nachsehen. */
  function onFocus(): void {
    schedule()
    window.setTimeout(schedule, 350)
  }

  onMounted(() => {
    window.visualViewport?.addEventListener('resize', schedule)
    document.addEventListener('focusin', onFocusIn)
  })
  onBeforeUnmount(() => {
    window.visualViewport?.removeEventListener('resize', schedule)
    document.removeEventListener('focusin', onFocusIn)
    if (frame !== null) cancelAnimationFrame(frame)
  })

  function onFocusIn(event: FocusEvent): void {
    if (event.target && event.target === field.value) onFocus()
  }
}
