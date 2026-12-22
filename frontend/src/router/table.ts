import type { RouteRecordRaw } from 'vue-router'
import {
  AREAS,
  AREA_LABELS,
  VIEWS,
  VIEWS_BY_AREA,
  VIEW_LABELS,
  defaultViewOf,
  type Area,
  type View,
} from './routes'

/**
 * `route.meta` ist sonst untypisiert — und an `meta.art` hängt nach dem Umbau
 * die halbe Navigation. Ein Tippfehler im Schlüssel ergäbe still `undefined`
 * und damit lautlos die falsche Ansicht.
 */
declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    public?: boolean
    /** Objektart des Bereichs — fehlt bei Aktuell, Papierkorb und Einstellungen. */
    art?: Area
    /** Darstellungsform innerhalb des Bereichs. */
    ansicht?: View
    /**
     * Seite ohne Bodenleiste, runden Knopf und Telefon-Kopfzeile der Shell
     * (`/erfassen`, `docs/spec-erfassen.md`, 13.1).
     */
    vollseite?: boolean
  }
}

/**
 * Deutschsprachige Pfade.
 *
 * Die Anwendung ist einsprachig; englische Routen wären eine Fremdsprache in
 * der Adressleiste ohne Gegenwert.
 *
 * **Aufbau der Adressen:** was die Anwendung *strukturiert*, steht im Pfad —
 * die Objektart (Aufgaben oder Termine) und die Ansicht. Was sie *filtert*,
 * steht in der Abfrage: Tag, Suche, Sortierung. Deshalb bleibt der Tag ein
 * Query-Parameter und wandert nicht in den Pfad; er ist in dieser Anwendung
 * ein Filter und kein Ort, und mobil ist das Auswahlfeld in der Filterleiste
 * der einzige Zugang dazu.
 *
 * Welche Ansichten ein Bereich hat, steht in `VIEWS_BY_AREA` — an einer
 * Stelle, aus der sowohl die Routen als auch der Umschalter entstehen. Eine
 * vierte Ansicht kostet dort einen Eintrag, hier keine Zeile.
 */

const VIEW_COMPONENTS: Record<View, () => Promise<unknown>> = {
  liste: () => import('@/views/ListView.vue'),
  kanban: () => import('@/views/BoardView.vue'),
  kalender: () => import('@/views/CalendarView.vue'),
}

/**
 * Wo ein Bereich für eine Ansicht eine eigene Komponente hat. Die Terminliste
 * gruppiert nach Tagen und hat mit der Aufgabenliste (Filter, Sortierung,
 * Abhaken) nichts gemein.
 */
const AREA_VIEW_COMPONENTS: Partial<Record<`${Area}-${View}`, () => Promise<unknown>>> = {
  'termine-liste': () => import('@/views/EventListView.vue'),
}

/** Eine Bereichsroute: ein Bereich, eine Ansicht. */
function areaRoute(art: Area, ansicht: View): RouteRecordRaw {
  return {
    path: `${art}/${ansicht}`,
    name: `${art}-${ansicht}`,
    component: AREA_VIEW_COMPONENTS[`${art}-${ansicht}`] ?? VIEW_COMPONENTS[ansicht],
    meta: {
      art,
      ansicht,
      // Der Titel benennt beides — ausser bei einem Bereich mit nur einer
      // Ansicht, wo der Zusatz nichts unterscheiden würde.
      title:
        VIEWS_BY_AREA[art].length > 1
          ? `${AREA_LABELS[art]} · ${VIEW_LABELS[ansicht]}`
          : AREA_LABELS[art],
    },
  }
}

const areaRoutes: RouteRecordRaw[] = AREAS.flatMap((art) =>
  VIEWS_BY_AREA[art].map((ansicht) => areaRoute(art, ansicht)),
)

/**
 * Ansichten, die es in einem Bereich **nicht mehr** gibt.
 *
 * Zurzeit nur `/termine/kanban` (die Terminliste gibt es seit 12.2026 wieder).
 * Solche Adressen stecken in Lesezeichen und im `?weiter=` offener
 * Anmeldevorgänge; sie stumm auf die Nicht-gefunden-Seite laufen zu lassen,
 * wäre die schlechteste Antwort. Die Vorgabe hängt am Gerät (`defaultViewOf`).
 */
const retiredViewRoutes: RouteRecordRaw[] = AREAS.flatMap((art) =>
  VIEWS.filter((ansicht) => !VIEWS_BY_AREA[art].includes(ansicht)).map(
    (ansicht): RouteRecordRaw => ({
      path: `${art}/${ansicht}`,
      redirect: (to) => ({ name: `${art}-${defaultViewOf(art)}`, query: to.query }),
    }),
  ),
)

/**
 * „Planen" ist im Aufgaben-Kalender aufgegangen.
 *
 * Die Ansicht zeigte immer eine Woche. Ohne ausdrückliches Raster landet die
 * alte Adresse deshalb in der Woche — und nicht im Monat, der Vorgabe des
 * Aufgaben-Kalenders, in dem man nichts in eine Stunde ziehen kann.
 */
const mergedViewRoutes: RouteRecordRaw[] = [
  {
    path: 'aufgaben/planen',
    redirect: (to) => ({
      name: 'aufgaben-kalender',
      query: { ...to.query, raster: to.query.raster ?? 'woche' },
    }),
  },
  // Termine hatten nie „Planen"; die Adresse führt wie jede fremde Ansicht
  // auf die Vorgabe des Bereichs.
  {
    path: 'termine/planen',
    redirect: (to) => ({ name: `termine-${defaultViewOf('termine')}`, query: to.query }),
  },
]

export const routes: RouteRecordRaw[] = [
  {
    // Die angemeldeten Ansichten teilen sich das Geruest mit Seitenleiste.
    path: '/',
    component: () => import('@/components/layout/AppShell.vue'),
    children: [
      {
        path: '',
        name: 'aktuell',
        component: () => import('@/views/TodayView.vue'),
        meta: { title: 'Aktuell' },
      },
      // «Neu erfassen» als eigene Seite (Handy; `docs/spec-erfassen.md`, 4.5).
      // Lazy wie alle Ansichten: `table.spec.ts` lädt diese Datei in Node.
      {
        path: 'erfassen',
        name: 'erfassen',
        component: () => import('@/views/CaptureView.vue'),
        meta: { title: 'Neu erfassen', vollseite: true },
      },
      // «Vervollständigen» als eigene Seite (Handy; Entwurf Orte, 7.8).
      {
        path: 'vervollstaendigen',
        name: 'vervollstaendigen',
        component: () => import('@/views/CompletenessView.vue'),
        meta: { title: 'Vervollständigen', vollseite: true },
      },
      ...areaRoutes,
      ...retiredViewRoutes,
      ...mergedViewRoutes,

      // Von Hand getippte Bereichsadressen landen in der Vorgabeansicht.
      ...AREAS.map((art): RouteRecordRaw => ({
        path: art,
        redirect: (to) => ({ name: `${art}-${defaultViewOf(art)}`, query: to.query }),
      })),

      // Alte Adressen. Kein Luxus: der Navigations-Guard legt das Ziel als
      // vollständigen Pfad in `?weiter=` ab, alte Pfade stecken also nicht nur
      // in Lesezeichen, sondern in jedem offenen Anmeldevorgang. Bewusst ohne
      // Namen, damit ein übersehenes `{ name: 'liste' }` laut scheitert.
      {
        path: 'liste',
        redirect: (to) => {
          const { art, ...rest } = to.query
          const ziel: Area = art === 'termine' ? 'termine' : 'aufgaben'
          return { name: `${ziel}-${defaultViewOf(ziel)}`, query: rest }
        },
      },
      { path: 'kalender', redirect: (to) => ({ name: 'termine-kalender', query: to.query }) },
      // Besorgen: nur noch die Einkaufsliste. Sendungen sind seit 22.12.2026
      // ein eigener Bereich (`sendungen`, unten): Eine Sendung muss nicht zu
      // einer Besorgung gehören und umgekehrt. Beides kein Bereich im Sinne
      // von `AREAS` — keine Tags, keine Ansichtsumschaltung.
      {
        path: 'besorgen',
        name: 'besorgen',
        component: () => import('@/views/ProcurementView.vue'),
        meta: { title: 'Besorgen' },
      },
      // Die alten Reiter-Adressen (Lesezeichen, PWA, `?weiter=`): Die Liste
      // hiess auch `/besorgen/liste`, die Sendungen `/besorgen/sendungen`. Die
      // Abfrage (`?status=` der Sendungen) wandert mit. Ohne Namen wie die
      // übrigen alten Adressen.
      { path: 'besorgen/liste', redirect: (to) => ({ name: 'besorgen', query: to.query }) },
      {
        path: 'besorgen/sendungen',
        redirect: (to) => ({ name: 'sendungen', query: to.query }),
      },
      {
        path: 'sendungen',
        name: 'sendungen',
        component: () => import('@/views/ShipmentsView.vue'),
        meta: { title: 'Sendungen' },
      },
      {
        path: 'besorgen/laden/:shopId',
        name: 'besorgen-laden',
        component: () => import('@/views/ShopModeView.vue'),
        props: true,
        meta: { title: 'Ladenmodus' },
      },
      {
        path: 'benachrichtigungen',
        name: 'benachrichtigungen',
        component: () => import('@/views/NotificationsView.vue'),
        meta: { title: 'Benachrichtigungen' },
      },
      {
        path: 'suche',
        name: 'suche',
        component: () => import('@/views/SearchView.vue'),
        meta: { title: 'Suche' },
      },
      { path: 'automatisierung', redirect: { name: 'automatisierung-regeln' } },
      {
        path: 'automatisierung/regeln',
        name: 'automatisierung-regeln',
        component: () => import('@/views/AutomationRulesView.vue'),
        meta: { title: 'Automatisierung' },
      },
      {
        path: 'automatisierung/regeln/neu',
        name: 'automatisierung-regel-neu',
        component: () => import('@/views/RuleEditorView.vue'),
        meta: { title: 'Neue Regel' },
      },
      {
        path: 'automatisierung/regeln/:id',
        name: 'automatisierung-regel',
        component: () => import('@/views/RuleEditorView.vue'),
        meta: { title: 'Regel bearbeiten' },
      },
      {
        path: 'automatisierung/protokoll',
        name: 'automatisierung-protokoll',
        component: () => import('@/views/AutomationRunsView.vue'),
        meta: { title: 'Protokoll' },
      },
      {
        path: 'bestaetigen',
        name: 'bestaetigen',
        component: () => import('@/views/PendingView.vue'),
        meta: { title: 'Zu bestätigen' },
      },
      {
        path: 'papierkorb',
        name: 'papierkorb',
        component: () => import('@/views/TrashView.vue'),
        meta: { title: 'Papierkorb' },
      },
      {
        path: 'einstellungen',
        name: 'einstellungen',
        component: () => import('@/views/SettingsView.vue'),
        meta: { title: 'Einstellungen' },
      },
      {
        path: 'einstellungen/einladungen',
        name: 'einladungen',
        component: () => import('@/views/InvitationsView.vue'),
        meta: { title: 'Einladungen' },
      },
    ],
  },
  {
    path: '/einrichtung',
    name: 'einrichtung',
    component: () => import('@/views/SetupView.vue'),
    meta: { public: true, title: 'Einrichtung' },
  },
  {
    path: '/anmelden',
    name: 'anmelden',
    component: () => import('@/views/LoginView.vue'),
    meta: { public: true, title: 'Anmelden' },
  },
  {
    path: '/einladung/:token',
    name: 'einladung',
    component: () => import('@/views/RedeemInvitationView.vue'),
    props: true,
    meta: { public: true, title: 'Einladung annehmen' },
  },
  {
    path: '/:pfad(.*)*',
    name: 'nicht-gefunden',
    component: () => import('@/views/NotFoundView.vue'),
    meta: { public: true, title: 'Nicht gefunden' },
  },
]
