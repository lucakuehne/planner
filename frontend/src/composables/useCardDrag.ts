import { onScopeDispose, ref, shallowRef } from 'vue'

/**
 * Ziehen mit Zeigerereignissen — bewusst kein HTML5-Drag-and-Drop.
 *
 * HTML5-DnD ist auf Touch unbrauchbar und lässt keine eigene Darstellung des
 * gezogenen Elements zu; beides braucht diese Anwendung. Das Ziehen aus „Zu
 * planen" in den Kalender folgt denselben Regeln, steht aber in
 * `useDragToPlan`: dort ist das Ziel keine Spalte, sondern eine Uhrzeit im
 * Stundenraster, und es entsteht ein Zeitblock statt einer Verschiebung.
 *
 * Vier Dinge, die hier leicht schiefgehen und deshalb festgelegt sind:
 *
 * 1. **Bewegung und Loslassen hängen am `window`, nicht am Griff.** Der erste
 *    Versuch verliess sich auf `setPointerCapture`. Das ging schief: das
 *    Loslassen geschieht über der Zielspalte, und kam es dort an statt beim
 *    Griff, endete der Zug nie — Geisterkarte und gesperrte Textauswahl blieben
 *    stehen, die Karte bewegte sich nicht. Am Fenster zu lauschen fängt das
 *    Ereignis, egal worauf es zeigt; die Erfassung bleibt zusätzlich bestehen,
 *    ist aber nicht mehr die Voraussetzung.
 * 2. **Das Ziel wird beim Loslassen frisch bestimmt**, nicht aus der letzten
 *    gedrosselten Prüfung übernommen. Wer schnell zieht und sofort loslässt,
 *    landet sonst im Nichts, weil das nächste Einzelbild nie kam.
 * 3. **Das Geisterelement muss durchlässig sein.** Es liegt unter dem Zeiger;
 *    ohne `pointer-events: none` träfe die Zielprüfung immer nur sich selbst.
 * 4. **`touch-action: none` auf dem Griff.** Ohne das scrollt der Browser auf
 *    dem Telefon die Seite und schickt sofort `pointercancel` — Ziehen wäre
 *    dort schlicht unmöglich.
 */

/** Ab so vielen Pixeln ist es ein Ziehen und kein verwackelter Klick. */
const MOVE_THRESHOLD = 6

/** So lange Halten ohne Bewegung gilt ebenfalls als Aufnehmen — der Touch-Fall. */
const HOLD_MS = 250

export interface CardDragOptions<T> {
  /** Darf dieses Element dort abgelegt werden? Entscheidet über die Markierung. */
  isValidTarget: (item: T, targetKey: string) => boolean
  /** Wird beim Loslassen über einem gültigen Ziel gerufen; `point` ist die Stelle des Loslassens. */
  onDrop: (item: T, targetKey: string, point: { x: number; y: number }) => void | Promise<void>
  /**
   * Waagerecht oder senkrecht mitscrollen, wenn der Zeiger an den Rand kommt.
   * `document.scrollingElement` scrollt die Seite (Rand = Rand des Fensters).
   * Mehrere Kandidaten sind erlaubt (Board: das Band waagrecht, die Spalte
   * unter dem Zeiger senkrecht, auf dem Handy die Seite); jeder scrollt nur,
   * wenn der Zeiger an seinem eigenen Rand steht.
   */
  scrollContainer?: (point: { x: number; y: number }) => Element | null | Array<Element | null>
  /**
   * Liste statt Board (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 7.2):
   * Auf dem Handy nimmt **nur Halten** die Zeile auf; wer vorher wischt,
   * scrollt die Liste. Die Zeile hat kein `touch-action: none` (sonst liesse
   * sie sich nicht scrollen), deshalb unterbindet ein `touchmove`-Lauscher
   * das Scrollen, solange gezogen wird.
   */
  touchHoldOnly?: boolean
}

export function useCardDrag<T>(options: CardDragOptions<T>) {
  /** Das gezogene Element. `shallowRef`: der Inhalt wird nie verändert. */
  const item = shallowRef<T | null>(null)
  const overKey = ref<string | null>(null)
  const pointer = ref({ x: 0, y: 0 })
  const size = ref({ width: 0, height: 0 })
  const offset = ref({ x: 0, y: 0 })

  let candidate: {
    item: T
    pointerId: number
    pointerType: string
    startX: number
    startY: number
    handle: HTMLElement
    timer: number
  } | null = null
  let frame = 0

  /** Das Ziel unter einem Punkt — oder null, wenn dort keines liegt. */
  function targetAt(x: number, y: number): string | null {
    for (const element of document.elementsFromPoint(x, y)) {
      const key = (element as HTMLElement).dataset?.column
      if (key) return key
    }
    return null
  }

  function validTargetAt(dragged: T, x: number, y: number): string | null {
    const key = targetAt(x, y)
    return key && options.isValidTarget(dragged, key) ? key : null
  }

  function begin(): void {
    if (!candidate || item.value !== null) return
    const { handle, pointerId, item: dragged } = candidate
    window.clearTimeout(candidate.timer)

    const box =
      handle.closest('[data-card], [data-task-id]')?.getBoundingClientRect() ??
      handle.getBoundingClientRect()
    size.value = { width: box.width, height: box.height }
    offset.value = { x: pointer.value.x - box.left, y: pointer.value.y - box.top }

    // Hilfreich, aber nicht die Voraussetzung: bleibt die Erfassung aus,
    // fangen die Fensterlauscher das Loslassen trotzdem.
    try {
      handle.setPointerCapture(pointerId)
    } catch {
      // Manche Zeiger lassen sich nicht erfassen. Nicht weiter schlimm.
    }
    document.body.classList.add('select-none')
    item.value = dragged
    // Ein kurzes Rütteln bestätigt das Aufnehmen, wo das Gerät es kann (nicht auf dem iPhone).
    if (candidate.pointerType === 'touch') navigator.vibrate?.(15)
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') cleanup()
  }

  /** Am Rand mitscrollen — sonst sind weit aussen liegende Ziele unerreichbar. */
  function autoScroll(x: number, y: number): void {
    const found = options.scrollContainer?.({ x, y }) ?? null
    for (const container of Array.isArray(found) ? found : [found]) {
      if (container) scrollEdge(container, x, y)
    }
  }

  function scrollEdge(container: Element, x: number, y: number): void {
    const box =
      container === document.scrollingElement
        ? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
        : container.getBoundingClientRect()
    const zone = 64
    const step = 14
    if (container.scrollWidth > container.clientWidth) {
      if (x < box.left + zone) container.scrollLeft -= step
      else if (x > box.right - zone) container.scrollLeft += step
    }
    if (container.scrollHeight > container.clientHeight) {
      if (y < box.top + zone) container.scrollTop -= step
      else if (y > box.bottom - zone) container.scrollTop += step
    }
  }

  function onMove(event: PointerEvent): void {
    if (!candidate || candidate.pointerId !== event.pointerId) return
    pointer.value = { x: event.clientX, y: event.clientY }

    if (!item.value) {
      const far =
        Math.abs(event.clientX - candidate.startX) > MOVE_THRESHOLD ||
        Math.abs(event.clientY - candidate.startY) > MOVE_THRESHOLD
      if (!far) return
      // In der Liste heisst Wischen vor der Haltezeit: scrollen, nicht ziehen.
      if (options.touchHoldOnly && candidate.pointerType !== 'mouse') {
        cleanup()
        return
      }
      begin()
    }

    // Der Browser würde sonst Text markieren oder die Seite scrollen.
    if (event.cancelable) event.preventDefault()

    // Die Zielprüfung kostet einen Reflow — einmal je Einzelbild genügt.
    if (frame) return
    frame = window.requestAnimationFrame(() => {
      frame = 0
      const dragged = item.value
      if (!dragged) return
      overKey.value = validTargetAt(dragged, pointer.value.x, pointer.value.y)
      autoScroll(pointer.value.x, pointer.value.y)
    })
  }

  function onUp(event: PointerEvent): void {
    if (!candidate || candidate.pointerId !== event.pointerId) return
    const dragged = item.value
    // Nach einem Zug ist das Loslassen kein Klick: sonst hakte eine gehaltene
    // und am Platz losgelassene Zeile ab, öffnete den Dialog oder den Laden.
    if (dragged) swallowNextClick()
    // Frisch bestimmt statt aus `overKey` übernommen: bei einem schnellen Zug
    // kam das letzte Einzelbild nie, und der Zug fiele lautlos aus.
    const target = dragged ? validTargetAt(dragged, event.clientX, event.clientY) : null
    cleanup()
    if (dragged && target) {
      void options.onDrop(dragged, target, { x: event.clientX, y: event.clientY })
    }
  }

  /**
   * Schluckt den einen `click`, den der Browser nach dem Loslassen an das
   * Element unter dem Finger schickt. Fällt keiner (Loslassen über einer
   * anderen Stelle), räumt der nächste `pointerdown` oder die Frist auf.
   */
  function swallowNextClick(): void {
    const swallow = (event: Event): void => {
      event.preventDefault()
      event.stopPropagation()
      release()
    }
    const release = (): void => {
      window.clearTimeout(timer)
      window.removeEventListener('click', swallow, true)
      window.removeEventListener('pointerdown', release, true)
    }
    const timer = window.setTimeout(release, 400)
    window.addEventListener('click', swallow, true)
    window.addEventListener('pointerdown', release, true)
  }

  /** Während des Ziehens scrollt der Finger nicht die Seite (Liste auf dem Handy). */
  function onTouchMove(event: TouchEvent): void {
    if (item.value !== null && event.cancelable) event.preventDefault()
  }

  /** Langes Drücken öffnet sonst das Kontextmenü (Android) über der gehaltenen Zeile. */
  function onContextMenu(event: Event): void {
    if (candidate || item.value !== null) event.preventDefault()
  }

  function onCancel(event: PointerEvent): void {
    if (!candidate || candidate.pointerId !== event.pointerId) return
    cleanup()
  }

  function listen(on: boolean): void {
    const method = on ? window.addEventListener : window.removeEventListener
    // `passive: false`, weil `onMove` das Scrollen unterbinden muss.
    method('pointermove', onMove as EventListener, { passive: false })
    method('pointerup', onUp as EventListener)
    method('pointercancel', onCancel as EventListener)
    method('keydown', onKeydown as EventListener)
    if (options.touchHoldOnly) {
      method('touchmove', onTouchMove as EventListener, { passive: false })
      method('contextmenu', onContextMenu as EventListener)
    }
  }

  function cleanup(): void {
    if (candidate) window.clearTimeout(candidate.timer)
    if (frame) window.cancelAnimationFrame(frame)
    frame = 0
    candidate = null
    item.value = null
    overKey.value = null
    document.body.classList.remove('select-none')
    listen(false)
  }

  function start(event: PointerEvent, dragged: T): void {
    if (!event.isPrimary || event.button !== 0) return
    cleanup()
    pointer.value = { x: event.clientX, y: event.clientY }
    candidate = {
      item: dragged,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      handle: event.currentTarget as HTMLElement,
      // Halten ohne Bewegung zählt auch — sonst käme man auf dem Telefon nie
      // über die Wegschwelle, ohne vorher die Seite zu scrollen.
      timer: window.setTimeout(begin, HOLD_MS),
    }
    listen(true)
  }

  // Wird die Ansicht mitten im Zug verlassen, bleibt sonst ein Lauscher am
  // Fenster und eine Geisterkarte im Dokument zurück.
  onScopeDispose(cleanup)

  return {
    /** Null, solange nichts gezogen wird. */
    item,
    /** Das gerade überfahrene, gültige Ziel. */
    overKey,
    pointer,
    size,
    offset,
    /** Auf `pointerdown` des Griffs — mehr muss die Komponente nicht binden. */
    start,
    /** Bricht einen laufenden Zug ab. */
    cancel: cleanup,
  }
}
