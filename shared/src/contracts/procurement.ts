import { z } from 'zod'
import { plainDateOf } from '../procurement/plain-date.js'
import {
  COMPLETENESS_FIELDS,
  EVENT_STATUSES,
  ISO_WEEKDAYS,
  ITEM_STATES,
  PROCUREMENT_HINT_KINDS,
  SHIPMENT_CHIP_KINDS,
  SHIPMENT_DIRECTIONS,
  SHIPMENT_DONE_VIA,
  SHIPMENT_OUT_KINDS,
  SHIPMENT_STATES,
  SHIPMENT_TABS,
  SHOP_KINDS,
  STATUS_CATEGORIES,
} from '../constants.js'
import { nameSchema } from './catalog.js'

/**
 * Besorgen & Sendungen: Läden, Einkaufsliste, Pakete.
 *
 * Diese Datei darf `tasks.ts` und `events.ts` **nicht** importieren — beide
 * importieren aus ihr (`planSlot` der Aufgabe, Kalendermarken, Heute-Karte),
 * und ein Ringbezug zwischen Vertragsdateien lässt einen der beiden Exporte
 * beim Laden `undefined` sein.
 */

const isoDateTime = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Erwartet wird ein ISO-8601-Zeitstempel.')

// Auch den Kalender prüfen: «2026-02-31» passt aufs Muster, liesse aber
// Postgres beim Cast auf DATE scheitern (500 statt 400).
const plainDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Erwartet wird ein Datum im Format JJJJ-MM-TT.')
  .refine(
    (v) =>
      plainDateOf(Number(v.slice(0, 4)), Number(v.slice(5, 7)), Number(v.slice(8, 10))) !== null,
    'Dieses Datum gibt es nicht.',
  )

const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Erwartet wird eine Uhrzeit HH:MM.')

/**
 * Ein ISO-Wochentag 1…7 — als Literal-Vereinigung und nicht als Zahl mit
 * Grenzen, damit der Typ `IsoWeekday` ist und ein `PlanSlot` ohne Umwandlung
 * aus dem Rumpf entsteht.
 */
const isoWeekdaySchema = z.literal([...ISO_WEEKDAYS])

const minutesSchema = z.number().int().min(5).max(1440)

/**
 * Ein Titel bis `max` Zeichen.
 *
 * Nicht `nameSchema.max(…)`: dessen Grenze von 200 bliebe daneben bestehen
 * (Zod sammelt die Prüfungen), und ein Sendungstitel mit 250 Zeichen, den die
 * Datenbank erlaubt, scheiterte schon am Rumpf.
 */
const titleSchema = (max: number) =>
  z
    .string()
    .trim()
    .min(1, 'Der Titel darf nicht leer sein.')
    .max(max, `Der Titel darf höchstens ${max} Zeichen haben.`)

export const shopKindSchema = z.enum(SHOP_KINDS)
export const shipmentDirectionSchema = z.enum(SHIPMENT_DIRECTIONS)
export const shipmentOutKindSchema = z.enum(SHIPMENT_OUT_KINDS)
export const shipmentStateSchema = z.enum(SHIPMENT_STATES)
export const itemStateSchema = z.enum(ITEM_STATES)
export const shipmentTabSchema = z.enum(SHIPMENT_TABS)
export const shipmentDoneViaSchema = z.enum(SHIPMENT_DONE_VIA)

// ── Orte (bisher Läden) ──────────────────────────────────────────────────────
//
// Pfade und Datenbank heissen weiter `shops` (Entwurf Orte, E1); `placeSchema`
// und die Typen `Place…` sind dieselben Verträge unter dem neuen Namen.

/** Ein Link zu einer Website: `http(s)://`, höchstens 2000 Zeichen. */
export const webUrlSchema = z
  .string()
  .trim()
  .max(2000, 'Der Link darf höchstens 2000 Zeichen haben.')
  .regex(/^https?:\/\//i, 'Der Link muss mit http:// oder https:// beginnen.')

export const shopSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** `STORE` = vor Ort, `ONLINE` = online. */
  kind: shopKindSchema,
  /** Adresse (vor Ort) für «In Karten öffnen». */
  address: z.string().nullable(),
  /** Website (online; freiwillig auch vor Ort). */
  websiteUrl: z.string().nullable(),
  /** Übliche Dauer eines Einkaufs in Minuten; `null` = Vorgabe (60). */
  defaultMinutes: z.number().nullable(),
  /** Offene Artikel, die diesen Ort an irgendeiner Stelle führen. */
  openItemCount: z.number(),
  /** Abholbereite Pakete und offene Abgaben mit diesem Ort. */
  pickupCount: z.number(),
  /**
   * Alle offenen Sendungen mit diesem Ort als Abhol- oder Abgabeort, auch
   * noch nicht bereite — für die Warnung beim Wechsel auf online.
   */
  pickupShipmentCount: z.number(),
  /** Offene Aufgaben mit diesem Ort als möglichem Ort oder Gang-Ort. */
  openTaskCount: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type ShopDto = z.infer<typeof shopSchema>
export const placeSchema = shopSchema
export type PlaceDto = ShopDto

export const createShopSchema = z.object({
  name: nameSchema.max(100, 'Der Name darf höchstens 100 Zeichen haben.'),
  /** Vorgabe `STORE`. */
  kind: shopKindSchema.optional(),
  /** Leer = keine Adresse. */
  address: z
    .string()
    .trim()
    .max(300, 'Die Adresse darf höchstens 300 Zeichen haben.')
    .nullable()
    .optional(),
  websiteUrl: webUrlSchema.nullable().optional(),
  defaultMinutes: minutesSchema.nullable().optional(),
})
export type CreateShopRequest = z.infer<typeof createShopSchema>
export const createPlaceSchema = createShopSchema
export type CreatePlaceRequest = CreateShopRequest

export const updateShopSchema = createShopSchema.partial()
export type UpdateShopRequest = z.infer<typeof updateShopSchema>
export const updatePlaceSchema = updateShopSchema
export type UpdatePlaceRequest = UpdateShopRequest

/** Die Wochentag-Einrastung eines wiederkehrenden Einkaufs (siehe `PlanSlot`). */
export const planSlotSchema = z.object({
  weekdays: z.array(isoWeekdaySchema).min(1).max(7),
  startTime: timeOfDay.nullable(),
  durationMinutes: minutesSchema,
})
export type PlanSlotDto = z.infer<typeof planSlotSchema>

export const planShopTripSchema = z.object({
  date: plainDate,
  startTime: timeOfDay.nullable().optional(),
  /** Vorgabe: `shop.defaultMinutes ?? 60`. */
  durationMinutes: minutesSchema.optional(),
  /** Vorgabe: `shopTripTitle` («Einkauf Coop»). */
  title: titleSchema(500).optional(),
  /**
   * Diesen Einkaufsschritt ohne Datum datieren, statt einen eigenen Gang
   * anzulegen. Nicht zusammen mit `repeat`.
   */
  stepId: z.uuid().optional(),
  /** Wiederholen; `date` muss auf einem der Wochentage liegen. */
  repeat: z
    .object({
      weekdays: z.array(isoWeekdaySchema).min(1).max(7),
      intervalWeeks: z.number().int().min(1).max(8),
    })
    .nullable()
    .optional(),
})
export type PlanShopTripRequest = z.infer<typeof planShopTripSchema>

// ── Artikel ──────────────────────────────────────────────────────────────────

export const itemShopSchema = z.object({
  shopId: z.string(),
  shopName: z.string(),
  shopKind: shopKindSchema,
  /** 0 = Hauptladen. */
  position: z.number(),
  priceRappen: z.number().nullable(),
  url: z.string().nullable(),
  /** Gelernte Gangreihenfolge in diesem Laden. */
  walkRank: z.number().nullable(),
})
export type ItemShopDto = z.infer<typeof itemShopSchema>

/** Ein Laden eines Artikels; die Stelle im Feld ist die `position`. */
export const itemShopInputSchema = z.object({
  shopId: z.string(),
  priceRappen: z.number().int().min(0).max(100_000_000).nullable().optional(),
  url: z
    .string()
    .max(2000)
    .regex(/^https?:\/\//i, 'Der Link muss mit http:// oder https:// beginnen.')
    .nullable()
    .optional(),
})
export type ItemShopInput = z.infer<typeof itemShopInputSchema>

export const itemShipmentRefSchema = z.object({
  shipmentId: z.string(),
  title: z.string(),
  direction: shipmentDirectionSchema,
  outKind: shipmentOutKindSchema.nullable(),
  state: shipmentStateSchema,
  quantityNote: z.string().nullable(),
})
export type ItemShipmentRefDto = z.infer<typeof itemShipmentRefSchema>

export const procurementItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  quantity: z.string().nullable(),
  note: z.string().nullable(),
  neededBy: z.string().nullable(),
  acquiredAt: z.string().nullable(),
  /** Wann der Artikel (wieder) auf die Liste kam. */
  listedAt: z.string(),
  /**
   * «Bestellt» ohne Sendung: seit wann. Nur gesetzt, solange die Bestellung
   * zählt (seit dem letzten «auf die Liste»); bleibt beim Abhaken stehen,
   * damit «Haken zurücknehmen» den Artikel wieder als bestellt zeigt.
   */
  orderedAt: z.string().nullable(),
  /** Wo bestellt (ohne Orte im Papierkorb); `null` = ohne Angabe. */
  orderedShopId: z.string().nullable(),
  orderedShopName: z.string().nullable(),
  state: itemStateSchema,
  /** `shops[0]` (ohne gelöschte Läden). */
  mainShopId: z.string().nullable(),
  /** Nach `position`, ohne gelöschte Läden. */
  shops: z.array(itemShopSchema),
  /** Nur die relevanten Verknüpfungen (siehe `itemState`). */
  shipments: z.array(itemShipmentRefSchema),
  /** Fehlende Angaben (nur `PLACE`), ohne die ignorierten (`missingItemFields`). */
  missing: z.array(z.enum(COMPLETENESS_FIELDS)),
  /** «Kein bestimmter Ort · nicht mehr fragen». */
  notNeeded: z.array(z.enum(COMPLETENESS_FIELDS)),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type ProcurementItemDto = z.infer<typeof procurementItemSchema>

export const createProcurementItemSchema = z.object({
  name: nameSchema,
  quantity: z.string().trim().max(50).nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
  neededBy: plainDate.nullable().optional(),
  /**
   * Die Läden in Reihenfolge (das erste ist der Hauptladen). Die
   * Schnellerfassung ohne `@` lässt das Feld **weg** statt `[]` zu schicken —
   * ein wieder auf die Liste gesetzter Artikel behält dann seine Läden.
   */
  shops: z.array(itemShopInputSchema).max(20).optional(),
  /** «Ignorieren» (Vervollständigen): nur `PLACE`; ein Ort löscht die Marke. */
  notNeeded: z.array(z.literal('PLACE')).max(1).optional(),
})
export type CreateProcurementItemRequest = z.infer<typeof createProcurementItemSchema>

/** `shops` ersetzt die Liste ganz. */
export const updateProcurementItemSchema = createProcurementItemSchema.partial()
export type UpdateProcurementItemRequest = z.infer<typeof updateProcurementItemSchema>

export const procurementItemWriteResultSchema = z.object({
  item: procurementItemSchema,
  /** Ein besorgter Artikel gleichen Namens wurde wieder auf die Liste gesetzt. */
  relisted: z.boolean(),
})
export type ProcurementItemWriteResultDto = z.infer<typeof procurementItemWriteResultSchema>

export const procurementItemFilterSchema = z.object({
  query: z.string().trim().max(200).optional(),
  /** Laden an beliebiger Stelle. */
  shopId: z.string().optional(),
  /** Vorgabe: alle. */
  states: z.array(itemStateSchema).optional(),
  /** Vorgabe 50, neueste zuerst; «Mehr anzeigen» erhöht in 50er-Schritten. */
  acquiredLimit: z.number().int().min(0).max(200).optional(),
})
export type ProcurementItemFilter = z.infer<typeof procurementItemFilterSchema>

export const procurementItemListSchema = z.object({
  items: z.array(procurementItemSchema),
  /** Alle besorgten Artikel, auch die über `acquiredLimit` hinaus. */
  acquiredTotal: z.number(),
})
export type ProcurementItemListDto = z.infer<typeof procurementItemListSchema>

export const itemSuggestionSchema = z.object({
  itemId: z.string(),
  name: z.string(),
  quantity: z.string().nullable(),
  state: itemStateSchema,
  shopIds: z.array(z.string()),
})
export type ItemSuggestionDto = z.infer<typeof itemSuggestionSchema>

export const acquireItemSchema = z.object({
  acquired: z.boolean(),
  /** Ladenmodus: lernt die Gangreihenfolge. */
  shopId: z.string().nullable().optional(),
  tickPosition: z.number().int().min(0).max(10_000).nullable().optional(),
  /** Offline: wann abgehakt wurde. */
  tickedAt: isoDateTime.optional(),
})
export type AcquireItemRequest = z.infer<typeof acquireItemSchema>

/** Höchstens so viele Artikel auf einmal «bestellt» setzen. */
export const ORDER_ITEMS_MAX = 100

/**
 * «Bestellt bei …» ohne Sendung bzw. «Wieder offen» (seit 22.12.2026).
 *
 * Idempotent über den Zielzustand: `ordered: true` setzt nur offene Artikel
 * (nicht besorgt, nicht unterwegs, noch nicht bestellt); `ordered: false`
 * nimmt die Bestellung zurück. Was sich nicht ändert, bleibt still, wie es
 * ist; welche Artikel sich geändert haben, steht in `changedItemIds` (darauf
 * zielt das Rückgängig).
 */
export const orderItemsSchema = z.object({
  itemIds: z.array(z.string()).min(1).max(ORDER_ITEMS_MAX),
  ordered: z.boolean(),
  /** Wo bestellt; nur mit `ordered: true`. Weggelassen = ohne Angabe. */
  shopId: z.string().min(1).nullable().optional(),
  /**
   * Rückgängig von «Wieder offen»: das alte «seit». Liegt es in der Zukunft
   * oder vor dem letzten «auf die Liste», gilt «jetzt».
   */
  orderedAt: isoDateTime.optional(),
  /**
   * Nur mit `ordered: false` (Rückgängig von «Bestellt bei …»): nimmt nur
   * Bestellungen mit genau diesem «seit» zurück. Eine inzwischen neu gesetzte
   * Bestellung (anderes Gerät) bleibt so stehen.
   */
  ifOrderedAt: isoDateTime.optional(),
})
export type OrderItemsRequest = z.infer<typeof orderItemsSchema>

export const orderItemsResultSchema = z.object({
  /** Alle genannten Artikel im neuen Stand, in der Reihenfolge der Anfrage. */
  items: z.array(procurementItemSchema),
  /** Nur die, deren Bestellung sich geändert hat. */
  changedItemIds: z.array(z.string()),
})
export type OrderItemsResultDto = z.infer<typeof orderItemsResultSchema>

// ── Sendungen ────────────────────────────────────────────────────────────────

export const shipmentItemSchema = z.object({
  itemId: z.string(),
  name: z.string(),
  quantity: z.string().nullable(),
  /** Menge in diesem Paket («2 von 4»). */
  quantityNote: z.string().nullable(),
  state: itemStateSchema,
})
export type ShipmentItemDto = z.infer<typeof shipmentItemSchema>

export const shipmentItemInputSchema = z.object({
  itemId: z.string(),
  quantityNote: z.string().trim().max(100).nullable().optional(),
})
export type ShipmentItemInput = z.infer<typeof shipmentItemInputSchema>

export const shipmentEventRefSchema = z.object({
  id: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  isAllDay: z.boolean(),
  status: z.enum(EVENT_STATUSES),
})
export type ShipmentEventRefDto = z.infer<typeof shipmentEventRefSchema>

export const shipmentTaskRefSchema = z.object({
  id: z.string(),
  title: z.string(),
  statusCategory: z.enum(STATUS_CATEGORIES),
  latestEndAt: z.string().nullable(),
  /**
   * Der Tag des Gangs (`tripDateOf`: frühester Zeitblock, sonst frühester
   * Beginn, sonst Deadline); `null` = ungeplant. Für «An den Gang am Sa
   * angehängt» — die Deadline allein nennte den falschen Tag.
   */
  tripDate: plainDate.nullable(),
})
export type ShipmentTaskRefDto = z.infer<typeof shipmentTaskRefSchema>

export const shipmentSchema = z.object({
  id: z.string(),
  direction: shipmentDirectionSchema,
  outKind: shipmentOutKindSchema.nullable(),
  title: z.string(),
  /** Händler. */
  shopId: z.string().nullable(),
  shopName: z.string().nullable(),
  /** Gruppiert die Pakete einer Bestellung. */
  orderRef: z.string().nullable(),
  carrier: z.string().nullable(),
  /** Nummer oder Link — es wird nichts abgefragt. */
  tracking: z.string().nullable(),
  expectedOn: z.string().nullable(),
  /** Das Lieferfenster; `null` auch, wenn der Termin gelöscht ist. */
  event: shipmentEventRefSchema.nullable(),
  /** `shipmentDate()`: Termin-Tag vor `expectedOn` bzw. `sendBy`. */
  date: z.string().nullable(),
  /** Abhol- bzw. Abgabeort. */
  pickupShopId: z.string().nullable(),
  pickupShopName: z.string().nullable(),
  readyAt: z.string().nullable(),
  pickupUntil: z.string().nullable(),
  sendBy: z.string().nullable(),
  replaceNeeded: z.boolean(),
  /** Der Gang; `null` auch, wenn die Aufgabe gelöscht ist. */
  task: shipmentTaskRefSchema.nullable(),
  /** Die Aufgabe wurde für diese Sendung erzeugt. */
  taskGenerated: z.boolean(),
  doneAt: z.string().nullable(),
  doneVia: shipmentDoneViaSchema.nullable(),
  state: shipmentStateSchema,
  isLate: z.boolean(),
  /** Ohne gelöschte Artikel. */
  items: z.array(shipmentItemSchema),
  /** Andere Sendungen mit gleicher Bestellnummer («Paket n von m»). */
  siblingCount: z.number(),
  note: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type ShipmentDto = z.infer<typeof shipmentSchema>

const shipmentFields = {
  /** Fehlt er, gilt `defaultShipmentTitle`. */
  title: titleSchema(300).optional(),
  shopId: z.string().nullable().optional(),
  orderRef: z.string().trim().max(200).nullable().optional(),
  carrier: z.string().trim().max(100).nullable().optional(),
  tracking: z.string().trim().max(2000).nullable().optional(),
  /** Nur IN. */
  expectedOn: plainDate.nullable().optional(),
  pickupShopId: z.string().nullable().optional(),
  /** Nur IN. */
  pickupUntil: plainDate.nullable().optional(),
  /** Nur OUT. */
  sendBy: plainDate.nullable().optional(),
  /** Nur OUT/RETURN. */
  replaceNeeded: z.boolean().optional(),
  note: z.string().max(5000).nullable().optional(),
  /** Beim Ändern: ersetzt die Liste. */
  items: z.array(shipmentItemInputSchema).max(100).optional(),
}

/**
 * Anlegen. Die Richtungsregeln entsprechen den CHECKs der Tabelle — hier
 * geprüft, damit ein falscher Rumpf ein 400 mit Feldpfad ergibt und keinen
 * Datenbankfehler.
 */
export const createShipmentSchema = z
  .object({
    direction: shipmentDirectionSchema,
    /** Pflicht bei OUT. */
    outKind: shipmentOutKindSchema.nullable().optional(),
    ...shipmentFields,
    /** Nur IN: «liegt bereit» gleich beim Anlegen. */
    readyAt: isoDateTime.nullable().optional(),
    /** Abholen bzw. Abgeben gleich einplanen (Vorgabe false). */
    planTask: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    const issue = (path: string, message: string): void => {
      ctx.addIssue({ code: 'custom', path: [path], message })
    }
    if (value.direction === 'OUT') {
      if (!value.outKind) issue('outKind', 'Bei einer ausgehenden Sendung fehlt die Art.')
      if (value.expectedOn != null) issue('expectedOn', 'Nur eingehende Sendungen werden erwartet.')
      if (value.readyAt != null) issue('readyAt', 'Nur eingehende Sendungen liegen bereit.')
      if (value.pickupUntil != null) {
        issue('pickupUntil', 'Eine Abholfrist gibt es nur bei eingehenden Sendungen.')
      }
    } else {
      if (value.outKind != null) issue('outKind', 'Eine eingehende Sendung hat keine Art.')
      if (value.sendBy != null) {
        issue('sendBy', 'Eine Aufgabefrist gibt es nur bei ausgehenden Sendungen.')
      }
    }
    if (value.replaceNeeded && value.outKind !== 'RETURN') {
      issue('replaceNeeded', '«Ersatz nötig» gibt es nur bei einer Rücksendung.')
    }
  })
export type CreateShipmentRequest = z.infer<typeof createShipmentSchema>

export const updateShipmentSchema = z.object({
  ...shipmentFields,
  /** Nur OUT; RETURN ↔ SEND. */
  outKind: shipmentOutKindSchema.optional(),
  /** Von Hand an einen Gang hängen oder lösen. */
  taskId: z.string().nullable().optional(),
})
export type UpdateShipmentRequest = z.infer<typeof updateShipmentSchema>

export const shipmentFilterSchema = z.object({
  /** READY | EXPECTED (= EXPECTED + OVERDUE) | TO_SEND | DONE; ohne: alle offenen. */
  tab: shipmentTabSchema.optional(),
  query: z.string().trim().max(200).optional(),
  taskId: z.string().optional(),
  itemId: z.string().optional(),
  /** Vorgabe 50. */
  limit: z.number().int().min(1).max(200).optional(),
  /** Nur für DONE (`done_at`, `id`). */
  cursor: z.string().optional(),
})
export type ShipmentFilter = z.infer<typeof shipmentFilterSchema>

export const shipmentPageSchema = z.object({
  items: z.array(shipmentSchema),
  nextCursor: z.string().nullable(),
  /** Immer über alle offenen Sendungen. */
  counts: z.object({ READY: z.number(), EXPECTED: z.number(), TO_SEND: z.number() }),
})
export type ShipmentPageDto = z.infer<typeof shipmentPageSchema>

export const splitShipmentSchema = z.object({
  moves: z
    .array(
      z.object({
        itemId: z.string(),
        /** SHARE: in beiden Paketen («4 Stühle»). */
        mode: z.enum(['MOVE', 'SHARE']),
        /** Im neuen Paket. */
        quantityNote: z.string().trim().max(100).nullable().optional(),
        /** Im alten Paket (nur SHARE). */
        remainingQuantityNote: z.string().trim().max(100).nullable().optional(),
      }),
    )
    .max(100),
  title: titleSchema(300).optional(),
  /**
   * Bestellnummer für **beide** Pakete. Pflicht, wenn die Quelle keine hat
   * (sonst 400 `ORDER_REF_REQUIRED`); hat die Quelle eine, wird ein
   * abweichender Wert auf beide geschrieben.
   */
  orderRef: z.string().trim().min(1).max(200).optional(),
})
export type SplitShipmentRequest = z.infer<typeof splitShipmentSchema>

/** Nur für Rückgängig, kein Knopf. */
export const mergeShipmentSchema = z.object({ intoShipmentId: z.string() })
export type MergeShipmentRequest = z.infer<typeof mergeShipmentSchema>

export const planErrandSchema = z.object({
  /** Abhol- bzw. Abgabeort; wird nach `pickup_shop_id` geschrieben. */
  placeShopId: z.string(),
})
export type PlanErrandRequest = z.infer<typeof planErrandSchema>

export const markShipmentReadySchema = z.object({
  /** Vorgabe: jetzt. */
  readyAt: isoDateTime.optional(),
  pickupShopId: z.string().nullable(),
  pickupUntil: plainDate.nullable(),
  /** Vorgabe true («vorangehakt»). */
  planPickup: z.boolean().optional(),
})
export type MarkShipmentReadyRequest = z.infer<typeof markShipmentReadySchema>

export const setShipmentDoneSchema = z.object({ done: z.boolean() })
export type SetShipmentDoneRequest = z.infer<typeof setShipmentDoneSchema>

export const createReturnSchema = z.object({
  /** Teilmenge der Artikel der Sendung, darf leer sein. */
  items: z.array(shipmentItemInputSchema).max(100),
  sendBy: plainDate.nullable().optional(),
  replaceNeeded: z.boolean().optional(),
  dropoffShopId: z.string().nullable().optional(),
  /** Vorgabe false. */
  planDropoff: z.boolean().optional(),
  title: titleSchema(300).optional(),
})
export type CreateReturnRequest = z.infer<typeof createReturnSchema>

export const deliveryWindowSchema = z.object({
  startsAt: isoDateTime,
  endsAt: isoDateTime,
  /** false → PROVISIONAL, true → PLANNED. */
  confirmed: z.boolean(),
})
export type DeliveryWindowRequest = z.infer<typeof deliveryWindowSchema>

/**
 * Wie sich eine Handlung zurücknehmen lässt — der Client führt es mit dem
 * Gegen-Endpunkt aus. `null` in der Antwort heisst: es war schon so, nichts
 * zurückzunehmen.
 */
export const procurementUndoSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('DELETE_SHIPMENT'), shipmentId: z.string() }),
  z.object({
    kind: z.literal('MERGE_SHIPMENT'),
    shipmentId: z.string(),
    intoShipmentId: z.string(),
  }),
  z.object({ kind: z.literal('SET_SHIPMENT_DONE'), shipmentId: z.string(), done: z.boolean() }),
  z.object({ kind: z.literal('UNREADY_SHIPMENT'), shipmentId: z.string() }),
  z.object({ kind: z.literal('UNPLAN_ERRAND'), shipmentId: z.string() }),
  z.object({ kind: z.literal('REMOVE_DELIVERY_WINDOW'), shipmentId: z.string() }),
  z.object({ kind: z.literal('SET_ITEM_ACQUIRED'), itemId: z.string(), acquired: z.boolean() }),
])
export type ProcurementUndoDto = z.infer<typeof procurementUndoSchema>

export const shipmentActionResultSchema = z.object({
  shipment: shipmentSchema,
  /** Aufteilen/Rücksendung: die neue Sendung. */
  created: shipmentSchema.nullable(),
  /** `null` = No-op (schon im Zielzustand). */
  undo: procurementUndoSchema.nullable(),
  /** Artikel, deren Zustand sich geändert hat. */
  changedItemIds: z.array(z.string()),
  /** Angehängte oder erzeugte Aufgabe (Abholen/Abgeben einplanen). */
  taskId: z.string().nullable(),
  taskCreated: z.boolean(),
})
export type ShipmentActionResultDto = z.infer<typeof shipmentActionResultSchema>

/**
 * Der Ladenmodus ohne Aufgaben — vollständig als `shopModeSchema` in
 * `tasks.ts` (mit «Aufgaben hier»; der Ringbezug verbietet es hier).
 */
export const shopModeBaseSchema = z.object({
  shop: shopSchema,
  /** OPEN mit diesem Ort an beliebiger Stelle, nach `walkRank` (leer zuletzt), dann Name. */
  items: z.array(procurementItemSchema),
  /** IN READY mit diesem Laden als Abholort. */
  pickups: z.array(shipmentSchema),
  /** OUT offen mit diesem Laden als Abgabeort. */
  dropoffs: z.array(shipmentSchema),
  /** Der früheste offene Gang mit Tag bis heute, sonst `null`. */
  task: shipmentTaskRefSchema.nullable(),
})

// ── Kalender, Heute, Briefing ────────────────────────────────────────────────

/** Eine Kalendermarke für eine Sendung ohne Aufgabe und ohne Termin. */
export const shipmentChipSchema = z.object({
  shipmentId: z.string(),
  title: z.string(),
  date: z.string(),
  kind: z.enum(SHIPMENT_CHIP_KINDS),
  direction: shipmentDirectionSchema,
  isOverdue: z.boolean(),
})
export type ShipmentChipDto = z.infer<typeof shipmentChipSchema>

export const shopCardSchema = z.object({
  shopId: z.string(),
  shopName: z.string(),
  shopKind: shopKindSchema,
  openItems: z.number(),
  pickups: z.number(),
  dropoffs: z.number(),
  taskId: z.string().nullable(),
  taskTitle: z.string().nullable(),
  tripDate: z.string().nullable(),
})
export type ShopCardDto = z.infer<typeof shopCardSchema>

export const procurementHintSchema = z.object({
  kind: z.enum(PROCUREMENT_HINT_KINDS),
  shipmentId: z.string().nullable(),
  itemId: z.string().nullable(),
  title: z.string(),
  date: z.string().nullable(),
  shopName: z.string().nullable(),
})
export type ProcurementHintDto = z.infer<typeof procurementHintSchema>

export const procurementSummarySchema = z.object({
  dueItems: z.number(),
  arrivingToday: z.array(z.object({ id: z.string(), title: z.string() })),
  pickups: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      place: z.string().nullable(),
      until: z.string().nullable(),
    }),
  ),
  sendsDue: z.array(z.object({ id: z.string(), title: z.string(), date: z.string().nullable() })),
  overdue: z.number(),
})
export type ProcurementSummaryDto = z.infer<typeof procurementSummarySchema>

/**
 * Ein Online-Ort mit Artikeln, die bald gebraucht werden (Entwurf Orte, 6.1):
 * «Online bestellen» statt «Kein Einkauf geplant».
 */
export const onlineCardSchema = z.object({
  shopId: z.string(),
  shopName: z.string(),
  websiteUrl: z.string().nullable(),
  /** Offene Artikel mit diesem Ort als Hauptort. */
  openItems: z.number(),
  /** Davon bald gebraucht (`neededBy` bis in drei Tagen oder vorbei). */
  dueItems: z.number(),
})
export type OnlineCardDto = z.infer<typeof onlineCardSchema>

export const todayProcurementSchema = z.object({
  /** Nur Vor-Ort-Orte. */
  shopCards: z.array(shopCardSchema),
  /** Online-Orte mit bald gebrauchten Artikeln. */
  onlineCards: z.array(onlineCardSchema),
  hints: z.array(procurementHintSchema),
  summary: procurementSummarySchema,
})
export type TodayProcurementDto = z.infer<typeof todayProcurementSchema>

/**
 * Leere Listen, Nullen — für Ansichten ohne Besorgen und als Platzhalter.
 *
 * Tief eingefroren: der Wert wird geteilt, und ein `push` an einer Stelle
 * landete sonst in jeder Antwort.
 */
export const EMPTY_TODAY_PROCUREMENT: TodayProcurementDto = Object.freeze({
  shopCards: Object.freeze([]),
  onlineCards: Object.freeze([]),
  hints: Object.freeze([]),
  summary: Object.freeze({
    dueItems: 0,
    arrivingToday: Object.freeze([]),
    pickups: Object.freeze([]),
    sendsDue: Object.freeze([]),
    overdue: 0,
  }),
}) as unknown as TodayProcurementDto

// ── intern (Backend), hier für Typ und Prüfung ──────────────────────────────

/** Was ein «erledigt» ausgelöst hat — damit «nicht erhalten» genau das zurücknimmt. */
export const shipmentDoneEffectsSchema = z.object({
  acquiredItemIds: z.array(z.string()),
  relistedItems: z.array(
    z.object({
      itemId: z.string(),
      previousAcquiredAt: z.string().nullable(),
      previousListedAt: z.string(),
    }),
  ),
  completedEventId: z.string().nullable(),
  previousEventStatus: z.enum(EVENT_STATUSES).nullable(),
  completedTaskId: z.string().nullable(),
})
export type ShipmentDoneEffects = z.infer<typeof shipmentDoneEffectsSchema>
