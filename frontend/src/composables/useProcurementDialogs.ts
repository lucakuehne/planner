import type {
  CreateProcurementItemRequest,
  CreateShipmentRequest,
  ShipmentShorthandKind,
} from '@planner/shared'
import { ref } from 'vue'

/**
 * Welche Besorgen-Dialoge gerade offen sind — modulweit.
 *
 * Sendungen und Artikel öffnen sich von überall: aus der Liste, aus Heute,
 * aus dem Kalender, aus einer Benachrichtigung, aus dem Aufgabendialog. Ein
 * einziger Wirt (`ProcurementDialogHost` in der `AppShell`) zeigt sie an;
 * alle anderen setzen nur diesen Zustand. So braucht keine Ansicht eine
 * eigene Kopie der Dialoge, und ein Tipp auf «Sendung öffnen» funktioniert
 * auf jeder Seite gleich.
 */

/** Vorbelegung für den Anlegemodus, etwa aus der Kurzschrift («Mehr Felder» in «Neu erfassen»). */
export type ShipmentDraft = Partial<CreateShipmentRequest> & { kind?: ShipmentShorthandKind }

/** Eine bestehende Sendung im Ändern-Modus. */
const shipmentId = ref<string | null>(null)
/** Ein bestehender Artikel im Ändern-Modus. */
const itemId = ref<string | null>(null)
/** Eine neue Sendung im Anlegemodus. */
const shipmentDraft = ref<ShipmentDraft | null>(null)
/** Ein neuer Artikel im Anlegemodus. */
const itemDraft = ref<CreateProcurementItemRequest | null>(null)

/*
 * Ändern und Anlegen derselben Art schliessen einander aus — es gibt je Art
 * nur einen Dialog. Sendung und Artikel dürfen dagegen gleichzeitig offen
 * sein: aus dem Artikeldialog heraus öffnet man seine Sendung.
 */

export function openShipment(id: string): void {
  shipmentDraft.value = null
  shipmentId.value = id
}

export function openItem(id: string): void {
  itemDraft.value = null
  itemId.value = id
}

export function newShipment(draft: ShipmentDraft = {}): void {
  shipmentId.value = null
  shipmentDraft.value = { ...draft }
}

export function newItem(draft: CreateProcurementItemRequest = { name: '' }): void {
  itemId.value = null
  itemDraft.value = { ...draft }
}

export function closeProcurementDialogs(): void {
  shipmentId.value = null
  itemId.value = null
  shipmentDraft.value = null
  itemDraft.value = null
}

export function useProcurementDialogs() {
  return {
    shipmentId,
    itemId,
    shipmentDraft,
    itemDraft,
    openShipment,
    openItem,
    newShipment,
    newItem,
    closeProcurementDialogs,
  }
}
