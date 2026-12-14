/**
 * Kleine, prüfbare Bausteine des Erfassens (`docs/spec-erfassen.md`; früher
 * die Schnellerfassung `QuickCapture.vue`): Fokusziel, Taste «Aufteilen» und
 * Sichtbarkeit des Reiters «Diktat». Die Kurzschrift gibt es nicht mehr
 * (`docs/spec-diktat-aendern.md`, Paket K).
 *
 * Ohne DOM-Abhängigkeit über `ParentNode` hinaus, damit die Tests in Node
 * mit einem nachgebauten Knoten auskommen (`docs/spec-diktat.md`, 5.3).
 */

import type { SubmitKeyMode } from './dictation-platform'

/**
 * Das Feld, das beim Öffnen des Blatts den Fokus bekommt: zuerst ein
 * mehrzeiliges Textfeld (Diktat), sonst das erste Eingabefeld.
 *
 * Der Fokus muss im Tipp-Ereignis selbst und **synchron** gesetzt werden,
 * sonst öffnet iOS die Tastatur nicht. Deshalb sucht diese Funktion nur und
 * wartet auf nichts.
 *
 * Ein per `v-show` ausgeblendetes Feld zählt nicht (das Diktat-Feld, solange
 * eine Aufnahme noch abschliesst): `focus()` bewirkte dort nichts. Dann
 * `null`, und der Aufrufer fokussiert das Fenster selbst.
 */
export function focusTarget(root: ParentNode): HTMLElement | null {
  const shown = (el: HTMLElement | null) => (el && el.style?.display !== 'none' ? el : null)
  const textarea = root.querySelector<HTMLElement>('textarea')
  if (textarea) return shown(textarea)
  return shown(root.querySelector<HTMLElement>('input'))
}

/**
 * Löst die Taste «Aufteilen» aus (`docs/spec-diktat-geraete-stufe2.md`,
 * A.2)? Nie, solange eine Eingabemethode noch zusammensetzt (Komposition,
 * etwa ein Akzent oder die Wortvorschläge der Tastatur).
 *
 * - Strg/⌘ + Eingabe teilt immer auf.
 * - Umschalt + Eingabe macht immer eine neue Zeile.
 * - Die Eingabetaste allein teilt nur im Modus `ENTER` auf (nur Touch:
 *   «Senden» der Bildschirmtastatur); mit Hardware-Tastatur (`MOD_ENTER`)
 *   macht sie eine neue Zeile.
 */
export function isSubmitKey(
  event: {
    key: string
    shiftKey: boolean
    ctrlKey: boolean
    metaKey: boolean
    isComposing: boolean
  },
  mode: SubmitKeyMode,
): boolean {
  if (event.isComposing || event.key !== 'Enter') return false
  if (event.ctrlKey || event.metaKey) return true
  if (event.shiftKey) return false
  return mode === 'ENTER'
}

/**
 * Ist der Reiter «Diktat» sichtbar (`docs/spec-diktat.md`, 5.4)?
 *
 * - eingerichtet (`enabled`) oder eine offene Prüfliste mit Karten;
 * - ein gespeicherter Text, auch ohne Karten: Er soll auch ohne Empfang oder
 *   ohne Schlüssel erreichbar bleiben («Dein Text bleibt gespeichert»);
 * - der Stand lädt noch oder ist ohne Empfang gescheitert, und zuletzt war
 *   der Reiter «Diktat» gewählt: dann nicht auf «Aufgabe» springen.
 */
export function dictationTabVisible(input: {
  enabled: boolean | undefined
  hasCards: boolean
  hasText: boolean
  statusPending: boolean
  statusFailed: boolean
  lastMode: string
}): boolean {
  if (input.enabled === true || input.hasCards || input.hasText) return true
  if (input.enabled === false) return false
  return input.lastMode === 'dictation' && (input.statusPending || input.statusFailed)
}
