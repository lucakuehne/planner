import { shallowRef } from 'vue'
import {
  readLastKind,
  writeLastKind,
  type NewEntryContext,
  type NewEntryKind,
} from '@/lib/new-entry'

/**
 * Das Fenster «Neu erfassen» — modulweit, wie `useProcurementDialogs`.
 *
 * Jede Ansicht setzt nur diesen Zustand (über den Knopf «+ Neu»); gezeigt
 * wird das Fenster einmal in der `AppShell`. Die Nummer `id` dient dort als
 * Schlüssel: jedes Öffnen beginnt mit einem frischen Formular.
 */
export interface NewEntryRequest {
  id: number
  kind: NewEntryKind
  context: NewEntryContext
}

const request = shallowRef<NewEntryRequest | null>(null)
let counter = 0

/**
 * `localStorage` oder `null`. Schon das Lesen der Eigenschaft wirft in
 * manchen privaten Fenstern, deshalb steht es im try/catch.
 */
function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** Öffnet das Fenster; `'zuletzt'` nimmt die zuletzt gespeicherte Art (Vorgabe Aufgabe). */
export function openNewEntry(kind: NewEntryKind | 'zuletzt', context: NewEntryContext = {}): void {
  counter += 1
  request.value = {
    id: counter,
    kind: kind === 'zuletzt' ? readLastKind(storage()) : kind,
    context: { ...context },
  }
}

export function closeNewEntry(): void {
  request.value = null
}

/** Nach erfolgreichem Speichern: diese Art nimmt «+ Neu» auf Heute das nächste Mal. */
export function rememberKind(kind: NewEntryKind): void {
  writeLastKind(storage(), kind)
}

export function useNewEntry() {
  return { request, openNewEntry, closeNewEntry }
}
