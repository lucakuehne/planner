/**
 * Wann ein Termin-Vorschlag für seinen Empfänger noch sichtbar ist.
 *
 * Ein Vorschlag gilt dem, der die auslösende Änderung gemacht hat. Er ist
 * sichtbar, solange diese Person Mitglied des Mandanten ist, dem er gehört —
 * verlässt sie ihn, verschwindet der Vorschlag aus Liste, Zähler und
 * Einzelabruf und lässt sich nicht mehr abschliessen.
 *
 * Erwartet den Alias `pc` (pending_confirmations).
 */
export const PENDING_VISIBLE = `
  EXISTS (SELECT 1 FROM workspace_members wm
           WHERE wm.workspace_id = pc.workspace_id AND wm.user_id = pc.user_id)`

/**
 * Darf der Empfänger das Objekt sehen, aus dem der Vorschlag kam? Sonst kein
 * Titel — das Objekt kann im Papierkorb liegen.
 */
export function sourceReadable(alias: string): string {
  return `${alias}.deleted_at IS NULL AND ${alias}.workspace_id = pc.workspace_id`
}
