import {
  endOfLocalDayExclusive,
  startOfLocalDay,
  type PlainDate,
  type TaskDto,
} from '@planner/shared'
import { onScopeDispose, ref, shallowRef } from 'vue'

/**
 * Eine Aufgabe aus „Zu planen" in eine Stunde des Kalenders ziehen.
 *
 * Herausgelöst aus der früheren Ansicht „Planen", die im Aufgaben-Kalender
 * aufgegangen ist. Zeigerereignisse statt HTML5-Drag-and-Drop, aus denselben
 * Gründen wie bei `useCardDrag`: HTML5-DnD taugt auf Touch nichts und lässt
 * keine eigene Darstellung des gezogenen Elements zu.
 *
 * Was hier festgelegt ist, weil es sonst leise schiefgeht:
 *
 * 1. **Erst ab einer Wegschwelle ist es ein Ziehen.** Derselbe Eintrag öffnet
 *    auf Klick die Aufgabe. Ohne Schwelle würde jeder leicht verwackelte Klick
 *    zum Zug, und der Klick ginge verloren.
 * 2. **Nach einem Zug wird der Klick verschluckt.** Lässt man über dem
 *    Ausgangseintrag los, feuert der Browser sonst zusätzlich einen Klick —
 *    und öffnet die Aufgabe, die man gerade nur einplanen wollte.
 * 3. **Bewegung und Loslassen hängen am `window`.** Losgelassen wird über dem
 *    Kalender, nicht über dem Eintrag.
 * 4. **Das Ziel wird beim Loslassen frisch bestimmt.** Bei einem schnellen Zug
 *    käme das letzte Einzelbild nie, und die Aufgabe fiele lautlos ins Nichts.
 * 5. **Am Rand wird mitgescrollt** — im Stundenraster, das in einem eigenen
 *    Behälter scrollt, und auf der Seite. Sonst wäre 20 Uhr unerreichbar,
 *    solange das Raster bei 8 Uhr steht.
 *
 * Ziel ist jede Spalte mit `data-day`; das setzt `WeekGrid` im Stundenraster.
 * Das Monatsraster hat bewusst keine — ohne Stunden gibt es keine Uhrzeit,
 * auf die eine Aufgabe fallen könnte.
 */

/** Wer keine Schätzung hinterlegt hat, bekommt eine Stunde. */
export const DEFAULT_PLAN_MINUTES = 60

/** Viertelstundenraster, wie beim Verschieben im Kalender. */
const SNAP_MINUTES = 15

/** Ab so vielen Pixeln ist es ein Ziehen und kein verwackelter Klick. */
const MOVE_THRESHOLD = 5

/** Abstand vom Rand, ab dem mitgescrollt wird, und Schrittweite je Bild. */
const EDGE = 48
const SCROLL_STEP = 12

export interface PlanSlot {
  date: PlainDate
  /** Minuten seit Tagesbeginn, auf die Viertelstunde gerundet. */
  minutes: number
}

/**
 * Minuten im Raster auf die Viertelstunde.
 *
 * Höchstens bis zur letzten Viertelstunde des Tages: ganz unten losgelassen
 * ergäbe sonst 24:00 — ein Block ohne Dauer.
 */
export function snapMinutes(raw: number): number {
  const snapped = Math.round(raw / SNAP_MINUTES) * SNAP_MINUTES
  return Math.min(Math.max(snapped, 0), 1440 - SNAP_MINUTES)
}

/**
 * Der Zeitblock, der beim Abwurf entsteht.
 *
 * So lang wie die Schätzung, ohne Schätzung eine Stunde — und nie über das
 * Tagesende hinaus: ein Block um 23 Uhr mit drei Stunden Schätzung soll nicht
 * still in den nächsten Tag hineinlaufen.
 *
 * Gerechnet ab dem tatsächlichen Tagesbeginn wie im Raster selbst, das 24
 * gleiche Stunden zeichnet. An einem 23-Stunden-Tag der Zeitumstellung läge
 * die unterste Stunde sonst hinter dem Tagesende; dann rückt der Anfang so
 * weit nach vorn, dass wenigstens eine Viertelstunde bleibt.
 */
export function blockForSlot(
  task: Pick<TaskDto, 'estimatedDurationMinutes'>,
  slot: PlanSlot,
): { startsAt: string; endsAt: string } {
  const estimate = task.estimatedDurationMinutes
  const minutes = estimate && estimate > 0 ? estimate : DEFAULT_PLAN_MINUTES
  const dayEnd = endOfLocalDayExclusive(slot.date).getTime()
  const start = Math.min(
    startOfLocalDay(slot.date).getTime() + slot.minutes * 60_000,
    dayEnd - SNAP_MINUTES * 60_000,
  )
  const end = Math.min(start + minutes * 60_000, dayEnd)
  return { startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString() }
}

/** Die Stunde unter einem Punkt — oder null, wenn dort kein Stundenraster liegt. */
function slotAt(x: number, y: number): PlanSlot | null {
  for (const element of document.elementsFromPoint(x, y)) {
    const day = (element as HTMLElement).dataset?.day
    if (!day) continue
    const box = element.getBoundingClientRect()
    if (box.height <= 0) return null
    return { date: day as PlainDate, minutes: snapMinutes(((y - box.top) / box.height) * 1440) }
  }
  return null
}

export interface DragToPlanOptions {
  /** Beim Loslassen über einer Stunde. */
  onDrop: (task: TaskDto, slot: PlanSlot) => void
}

export function useDragToPlan(options: DragToPlanOptions) {
  /** Die gezogene Aufgabe — null, solange nur gedrückt, aber nicht gezogen wird. */
  const dragging = shallowRef<TaskDto | null>(null)
  const pointer = ref({ x: 0, y: 0 })
  /** Die Stunde, über der der Zeiger gerade steht — für die Anzeige im Geist. */
  const target = ref<PlanSlot | null>(null)

  let candidate: { task: TaskDto; pointerId: number; startX: number; startY: number } | null = null
  let frame = 0
  let swallowClick = false

  function begin(task: TaskDto): void {
    dragging.value = task
    // Eine Markierung, die zwischen Drücken und Schwelle begonnen hat, würde
    // sonst über die halbe Seite mitgezogen.
    window.getSelection()?.removeAllRanges()
    document.body.classList.add('select-none')
    frame = window.requestAnimationFrame(tick)
  }

  /**
   * Je Einzelbild: Ziel bestimmen und am Rand scrollen.
   *
   * Als Schleife statt im `pointermove`: wer den Zeiger am Rand still hält,
   * erwartet, dass es weiterscrollt — dabei kommt aber kein Bewegungsereignis.
   */
  function tick(): void {
    if (!dragging.value) return
    const { x, y } = pointer.value
    target.value = slotAt(x, y)
    autoScroll(x, y)
    frame = window.requestAnimationFrame(tick)
  }

  function autoScroll(x: number, y: number): void {
    const container = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop-scroll]')
    if (container && container.scrollHeight > container.clientHeight) {
      const box = container.getBoundingClientRect()
      if (y < box.top + EDGE) container.scrollTop -= SCROLL_STEP
      else if (y > box.bottom - EDGE) container.scrollTop += SCROLL_STEP
    }
    if (y < EDGE) window.scrollBy(0, -SCROLL_STEP)
    else if (y > window.innerHeight - EDGE) window.scrollBy(0, SCROLL_STEP)
  }

  function onMove(event: PointerEvent): void {
    if (!candidate || candidate.pointerId !== event.pointerId) return
    pointer.value = { x: event.clientX, y: event.clientY }
    if (!dragging.value) {
      const far =
        Math.abs(event.clientX - candidate.startX) > MOVE_THRESHOLD ||
        Math.abs(event.clientY - candidate.startY) > MOVE_THRESHOLD
      if (!far) return
      begin(candidate.task)
    }
    // Der Browser würde sonst Text markieren oder die Seite scrollen.
    if (event.cancelable) event.preventDefault()
  }

  function onUp(event: PointerEvent): void {
    if (!candidate || candidate.pointerId !== event.pointerId) return
    const task = dragging.value
    const slot = task ? slotAt(event.clientX, event.clientY) : null
    cleanup()
    if (!task) return // Kein Zug, sondern ein Klick — der Eintrag behandelt ihn selbst.

    swallowNextClick()
    if (slot) options.onDrop(task, slot)
  }

  /** Der Klick kommt unmittelbar nach dem Loslassen, noch vor jedem Timer. */
  function swallowNextClick(): void {
    swallowClick = true
    window.setTimeout(() => (swallowClick = false), 0)
  }

  function onCancel(event: PointerEvent): void {
    if (!candidate || candidate.pointerId !== event.pointerId) return
    cleanup()
  }

  /**
   * Nach Esc mitten im Zug ist die Taste noch gedrückt. Lässt man sie über dem
   * Ausgangseintrag los, feuert der Browser einen Klick — und öffnete die
   * Aufgabe, obwohl man gerade abgebrochen hat. Deshalb wird auf dieses eine
   * Loslassen noch gewartet und der Klick danach verschluckt.
   */
  let releaseAfterEscape: ((event: PointerEvent) => void) | null = null

  function awaitReleaseAfterEscape(pointerId: number): void {
    stopAwaitingRelease()
    const handler = (event: PointerEvent): void => {
      if (event.pointerId !== pointerId) return
      stopAwaitingRelease()
      if (event.type === 'pointerup') swallowNextClick()
    }
    releaseAfterEscape = handler
    window.addEventListener('pointerup', handler as EventListener)
    window.addEventListener('pointercancel', handler as EventListener)
  }

  function stopAwaitingRelease(): void {
    if (!releaseAfterEscape) return
    window.removeEventListener('pointerup', releaseAfterEscape as EventListener)
    window.removeEventListener('pointercancel', releaseAfterEscape as EventListener)
    releaseAfterEscape = null
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return
    // Nur nach einem echten Zug: vor der Schwelle war es noch ein Klick, und
    // der soll die Aufgabe weiterhin öffnen.
    const pointerId = dragging.value && candidate ? candidate.pointerId : null
    cleanup()
    if (pointerId !== null) awaitReleaseAfterEscape(pointerId)
  }

  function listen(on: boolean): void {
    const method = on ? window.addEventListener : window.removeEventListener
    // `passive: false`, weil `onMove` das Scrollen unterbinden muss.
    method('pointermove', onMove as EventListener, { passive: false })
    method('pointerup', onUp as EventListener)
    method('pointercancel', onCancel as EventListener)
    method('keydown', onKeydown as EventListener)
  }

  function cleanup(): void {
    if (frame) window.cancelAnimationFrame(frame)
    frame = 0
    candidate = null
    dragging.value = null
    target.value = null
    document.body.classList.remove('select-none')
    listen(false)
  }

  /** Auf `pointerdown` des Eintrags. */
  function start(event: PointerEvent, task: TaskDto): void {
    if (!event.isPrimary || event.button !== 0) return
    cleanup()
    stopAwaitingRelease()
    swallowClick = false
    pointer.value = { x: event.clientX, y: event.clientY }
    candidate = { task, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY }
    listen(true)
  }

  /** Im Klick-Handler des Eintrags: war das gerade das Ende eines Zugs? */
  function consumeClick(): boolean {
    if (!swallowClick) return false
    swallowClick = false
    return true
  }

  // Wird die Ansicht mitten im Zug verlassen, blieben sonst Lauscher am
  // Fenster und ein Geist im Dokument zurück.
  onScopeDispose(() => {
    cleanup()
    stopAwaitingRelease()
  })

  return { dragging, pointer, target, start, consumeClick, cancel: cleanup }
}
