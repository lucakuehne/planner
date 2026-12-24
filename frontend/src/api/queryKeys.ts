/**
 * Query-Schlüssel von Hand, bewusst nicht generiert.
 *
 * Der SSE-Client muss gezielt einzelne Schlüssel entwerten, wenn ein
 * Änderungsereignis eintrifft. Ein Generator wie Orval erzeugt seine eigenen
 * Schlüssel, die dafür wieder überschrieben werden müssten — dann ist die
 * Handschrift von Anfang an der kürzere Weg.
 *
 * Aufbau: von grob nach fein, damit `invalidateQueries` über ein Präfix
 * ganze Bereiche trifft (`qk.tasks.all` entwertet auch jede Detailabfrage).
 */
export const qk = {
  auth: {
    all: ['auth'] as const,
    me: () => [...qk.auth.all, 'me'] as const,
    setupStatus: () => [...qk.auth.all, 'setup-status'] as const,
    invitations: () => [...qk.auth.all, 'invitations'] as const,
  },

  workspaces: {
    all: ['workspaces'] as const,
    list: () => [...qk.workspaces.all, 'list'] as const,
    current: () => [...qk.workspaces.all, 'current'] as const,
  },
  tasks: {
    all: ['tasks'] as const,
    list: (filters?: unknown) => [...qk.tasks.all, 'list', filters ?? null] as const,
    detail: (id: string) => [...qk.tasks.all, 'detail', id] as const,
  },
  events: {
    all: ['events'] as const,
    detail: (id: string) => [...qk.events.all, 'detail', id] as const,
  },
  calendar: {
    all: ['calendar'] as const,
    window: (from: string, to: string) => [...qk.calendar.all, 'window', from, to] as const,
  },
  tags: {
    all: ['tags'] as const,
  },
  statusSet: {
    all: ['status-set'] as const,
    current: () => [...qk.statusSet.all, 'current'] as const,
  },
  // Kommentare und Verlauf hängen an einer Entität, nicht an einem Typ allein —
  // deshalb beides im Schlüssel.
  comments: {
    all: ['comments'] as const,
    of: (entityType: string, entityId: string) =>
      [...qk.comments.all, entityType, entityId] as const,
  },
  activity: {
    all: ['activity'] as const,
    of: (entityType: string, entityId: string) =>
      [...qk.activity.all, entityType, entityId] as const,
  },
  trash: {
    all: ['trash'] as const,
  },
  capacity: {
    all: ['capacity'] as const,
    global: () => [...qk.capacity.all, 'global'] as const,
  },
  pending: {
    all: ['pending'] as const,
  },
  automation: {
    all: ['automation'] as const,
  },
  templates: {
    all: ['templates'] as const,
    list: (filter?: unknown) => [...qk.templates.all, 'list', filter ?? null] as const,
  },
  notifications: {
    all: ['notifications'] as const,
    list: (filter?: unknown) => [...qk.notifications.all, 'list', filter ?? null] as const,
    unread: () => [...qk.notifications.all, 'unread'] as const,
  },
  settings: {
    all: ['settings'] as const,
  },
  // Besorgen: Läden, Einkaufsliste, Sendungen. Ein gemeinsames Präfix, weil
  // fast jede Handlung mehrere davon betrifft (ein erhaltenes Paket ändert
  // Sendung, Artikel und Ladenmodus).
  /**
   * Ortssuche (OpenStreetMap über den Server). Bewusst nicht unter
   * `procurement`: jede Änderung beim Besorgen entwertet jenes Präfix, die
   * Treffer der Suche ändern sich dadurch aber nicht.
   */
  placeSearch: (q: string, explicit = false) =>
    ['place-search', q, explicit ? 'genau' : 'tippen'] as const,

  procurement: {
    all: ['procurement'] as const,
    shops: () => [...qk.procurement.all, 'shops'] as const,
    items: (filter?: unknown) => [...qk.procurement.all, 'items', filter ?? null] as const,
    item: (id: string) => [...qk.procurement.all, 'item', id] as const,
    suggestions: (q: string) => [...qk.procurement.all, 'suggest', q] as const,
    shipments: (filter?: unknown) => [...qk.procurement.all, 'shipments', filter ?? null] as const,
    shipment: (id: string) => [...qk.procurement.all, 'shipment', id] as const,
    shopMode: (shopId: string) => [...qk.procurement.all, 'shop-mode', shopId] as const,
  },
  // Vervollständigen: die Zahl und die Warteschlange des Durchgangs. Neu
  // geladen über `refreshCompleteness` (gedrosselt), nicht über `keysForEntity`.
  completeness: {
    all: ['completeness'] as const,
    summary: () => [...qk.completeness.all, 'summary'] as const,
    queue: () => [...qk.completeness.all, 'queue'] as const,
  },
  dictation: {
    all: ['dictation'] as const,
    status: () => [...qk.dictation.all, 'status'] as const,
    voiceStatus: () => [...qk.dictation.all, 'voice-status'] as const,
    samples: () => [...qk.dictation.all, 'samples'] as const,
    sample: (id: string) => [...qk.dictation.samples(), id] as const,
  },
} as const

/**
 * Übersetzt ein SSE-Ereignis in die zu entwertenden Schlüssel.
 *
 * Absichtlich grob: ein geänderter Termin betrifft auch jedes Kalenderfenster
 * und jede Auslastungszahl. Feiner zu entwerten würde bedeuten, die
 * Abhängigkeiten der Auslastungsrechnung im Frontend nachzubilden — genau die
 * Doppelung, die `@planner/shared` vermeiden soll.
 */
export function keysForEntity(entityType: string, entityId: string): readonly unknown[][] {
  switch (entityType) {
    // „Heute" hängt an allen dreien — ohne den Schlüssel bliebe die Startseite
    // stehen, wenn am Handy oder durch eine Regel etwas dazukommt.
    // Aufgaben und Termine tragen Gänge und Lieferfenster — abhaken bzw.
    // «Durchgeführt» erledigt Sendungen mit.
    case 'TASK':
      return [
        [...qk.tasks.all],
        [...qk.calendar.all],
        [...qk.tasks.detail(entityId)],
        ['today'],
        [...qk.procurement.all],
      ]
    case 'EVENT':
      return [
        [...qk.events.all],
        [...qk.calendar.all],
        [...qk.events.detail(entityId)],
        ['today'],
        [...qk.procurement.all],
      ]
    // Eine Sendung erscheint im Kalender, an Aufgaben (Deadline-Sperre,
    // Zähler) und an Terminen (Lieferfenster).
    case 'SHIPMENT':
      return [
        [...qk.procurement.all],
        [...qk.calendar.all],
        [...qk.tasks.all],
        [...qk.events.all],
        ['today'],
      ]
    case 'PROCUREMENT_ITEM':
      return [[...qk.procurement.all], ['today']]
    // Ein umbenannter oder gelöschter Ort ändert auch den Ortsnamen an Aufgaben
    // und den Ort verknüpfter Termine (Entwurf Orte, 5.3).
    case 'SHOP':
      return [
        [...qk.procurement.all],
        [...qk.tasks.all],
        [...qk.events.all],
        [...qk.calendar.all],
        ['today'],
      ]
    case 'TIME_BLOCK':
      return [[...qk.calendar.all], [...qk.tasks.all], ['today']]
    case 'PENDING_CONFIRMATION':
      return [[...qk.pending.all]]
    case 'AUTOMATION_RUN':
      return [[...qk.automation.all]]
    case 'NOTIFICATION':
      return [[...qk.notifications.all]]
    default:
      return [[entityType.toLowerCase()]]
  }
}
