import { coversFlag, type DictationAsk, type DictationFlag, type ShopDto } from '@planner/shared'
import { computed, nextTick, type Ref } from 'vue'
import type { DictationCard } from '@/lib/dictation-drafts'
import { answerNotice, asksOf } from '@/lib/dictation-review'
import { injectDictation } from './useDictation'
import { finePointer } from './useModalFocus'
import { useNow } from './useNow'

/** Der erste Antwortknopf einer offenen Frage, innerhalb einer Karte. */
export const OPEN_ASK_SELECTOR = '[data-ask-open] [role="radio"]'

/**
 * Rückfragen einer Karte der Prüfliste (`docs/entwurf-rueckfragen.md`, Stufe
 * 1), gleich für neue Einträge und Änderungen: was angezeigt wird, welche
 * Marken dafür wegfallen, und wohin der Fokus nach einer Antwort geht.
 *
 * Aufgeklappt zeigt der Editor dieselben Felder; dann bleibt nur «Was ist
 * das?» stehen, und die Marken sind wieder da.
 */
export function useCardAsks(options: {
  card: () => DictationCard
  /** Der Name der Karte für Vorleser. */
  title: () => string
  shops: () => readonly ShopDto[]
  open: () => boolean
  root: Ref<HTMLElement | null>
  toggleOpen: () => void
  /** Für die Live-Region der Prüfliste. */
  answered: (text: string) => void
}) {
  const dictation = injectDictation()
  const now = useNow()

  const asks = computed(() =>
    asksOf(options.card(), dictation.record.value?.pendingCommit ?? [], {
      now: now.value,
      shops: options.shops(),
    }),
  )
  const rows = computed(() =>
    options.open() ? asks.value.filter((ask) => ask.id === 'KIND') : asks.value,
  )

  /** Steht diese Marke schon als sichtbare Zeile da? */
  const covered = (flag: DictationFlag) => coversFlag(rows.value, flag)

  const focusTitle = () =>
    options.root.value
      ?.querySelector<HTMLElement>('[data-card-title]')
      ?.focus({ preventScroll: true })

  async function answer(ask: DictationAsk, value: string): Promise<void> {
    const title = options.title()
    const pressed = options.root.value?.querySelector(
      `[data-ask="${ask.id}"] [data-ask-value="${value}"]`,
    )
    const before = options.card()
    dictation.answer(before.entryId, ask.id, value)
    await nextTick()
    if (options.card() !== before) options.answered(answerNotice(title, ask, value))
    // Der Fokus bleibt auf dem Knopf. Verschwand er mit seiner Zeile: zur nächsten Frage.
    const active = document.activeElement
    if (!pressed || pressed.isConnected || (active && active !== document.body)) return
    const next = options.root.value?.querySelector<HTMLElement>(OPEN_ASK_SELECTOR)
    if (next) next.focus({ preventScroll: true })
    else focusTitle()
  }

  /**
   * «andere»: die Karte aufklappen und zum Feld gehen. Am Telefon bekommt der
   * Titel den Fokus, damit keine Tastatur und kein Rad ungefragt aufgeht.
   */
  async function other(ask: DictationAsk): Promise<void> {
    if (!options.open()) options.toggleOpen()
    await nextTick()
    const box = options.root.value?.querySelector<HTMLElement>(`[data-ask-field~="${ask.field}"]`)
    // In einem Feld aus mehreren Teilen zuerst die Wahl unter den mehrdeutigen Orten.
    const inside = (selector: string) => box?.querySelector<HTMLElement>(selector)
    const field = box?.matches('input, select')
      ? box
      : (inside('select') ?? inside('input') ?? inside('button'))
    if (field && finePointer()) field.focus({ preventScroll: true })
    else focusTitle()
    ;(field ?? box)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  return { rows, covered, answer, other, disabled: dictation.committing }
}
