/**
 * Schutz für ein Auswahlfeld, das sofort wirkt. Unter Windows wechseln ↑/↓ und
 * Buchstaben auf einem **geschlossenen** Auswahlfeld den Wert und lösen
 * `change` aus: Wer mit ↓ zum vierten Eintrag will, speicherte unterwegs drei
 * andere. Geschlossen werden diese Tasten deshalb geschluckt; geöffnet
 * (Leertaste, F4, Alt + ↓, Klick) wählen sie wie gewohnt.
 *
 * `listeners` ans `<select>` (`v-on`), `closed()` bei `change` rufen. Ob die
 * Auswahl offen ist, verrät der Browser nicht; es ist geschätzt.
 */
const STEP_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])

export function useSelectKeyGuard() {
  let open = false

  function closed(): void {
    open = false
  }

  function keydown(event: KeyboardEvent): void {
    const opens =
      event.key === ' ' ||
      event.key === 'F4' ||
      (event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp'))
    if (opens) {
      open = !open
      return
    }
    if (event.key === 'Escape' || event.key === 'Enter' || event.key === 'Tab') {
      closed()
      return
    }
    if (open || event.ctrlKey || event.metaKey) return
    if (STEP_KEYS.has(event.key) || event.key.length === 1) event.preventDefault()
  }

  /** Ein Klick öffnet die Auswahl; Escape, Auswahl oder Wegklicken schliessen sie. */
  function pointerdown(): void {
    open = true
  }

  return { listeners: { keydown, pointerdown, blur: closed }, closed }
}
