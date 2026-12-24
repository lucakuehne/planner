import { reactive, watch } from 'vue'
import {
  AREAS,
  defaultViewOf,
  isArea,
  isNarrowScreen,
  isViewOf,
  storedViewOf,
  viewShownOn,
  type Area,
  type View,
} from '@/router/routes'

/**
 * Welche Ansicht ein Bereich zuletzt hatte.
 *
 * Nur dafür zuständig, **wohin ein Link zeigt** — nicht dafür, was eine
 * Adresse anzeigt. Jede Adresse trägt ihre Ansicht im Pfad, ein geteilter Link
 * zeigt beim Empfänger also dasselbe wie beim Absender. Das ist der
 * Unterschied zu gespeicherten Ansichten, die es hier bewusst nicht gibt: der
 * Filterzustand liegt weiterhin ausschliesslich in der Adresszeile.
 *
 * Ohne dieses Gedächtnis führte der Weg „im Terminkalender arbeiten → kurz zu
 * Heute → zurück zu Terminen" jedes Mal in die Liste.
 *
 * Gespeichert wird im Browser, also **je Gerät**: am Handy die Terminliste,
 * am Computer der Kalender, ohne dass das eine das andere überschreibt.
 *
 * Eine Ansicht, die es auf dem Handy nicht gibt (das Kanban der Aufgaben,
 * `NARROW_HIDDEN_VIEWS`), bleibt gespeichert, zählt auf schmalem Bildschirm
 * aber nicht: Links führen dann in die Vorgabe des Bereichs (die Liste).
 */
const STORAGE_KEY = 'planner.ansicht'

/**
 * Fassung des gespeicherten Werts.
 *
 * Fassung 2 (12.2026) kam mit der Terminliste. Davor gab es für Termine nur
 * den Kalender, und weil der ganze Eintrag bei jedem Besuch neu geschrieben
 * wurde, steht dort fast überall `termine: "kalender"` — ohne dass je jemand
 * gewählt hätte. Diesen Wert zu übernehmen, hiesse die neue Vorgabe (am Handy
 * die Liste) für alle bisherigen Nutzer still aufzuheben.
 */
const STORAGE_VERSION = 2

/** Der gespeicherte Wert, auf den heutigen Stand gebracht. Rein, ohne Speicherzugriff. */
export function preferenceFromStorage(stored: unknown, narrow: boolean): Record<Area, View> {
  const result = Object.fromEntries(
    AREAS.map((area) => [area, defaultViewOf(area, narrow)]),
  ) as Record<Area, View>
  if (!stored || typeof stored !== 'object') return result
  const entries = stored as Record<string, unknown>
  const current = entries.version === STORAGE_VERSION
  for (const [area, value] of Object.entries(entries)) {
    if (!isArea(area)) continue
    if (area === 'termine' && !current) continue
    // Ein gespeicherter Wert kann veraltet sein, wenn ein Bereich eine
    // Ansicht verliert; „planen" ist im Kalender aufgegangen.
    const view = storedViewOf(area, value)
    if (view) result[area] = view
  }
  return result
}

function readStored(): unknown {
  // Zugriff auf den Speicher kann werfen — privates Fenster, blockierte
  // Website-Daten. Die Anwendung muss auch dann vollständig funktionieren.
  try {
    return JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}')
  } catch {
    return null
  }
}

const preference = reactive<Record<Area, View>>(
  preferenceFromStorage(readStored(), isNarrowScreen()),
)

watch(
  preference,
  (next) => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ version: STORAGE_VERSION, ...next }),
      )
    } catch {
      // Nicht schreibbar: die Vorliebe gilt dann nur für diese Sitzung.
    }
  },
  { deep: true },
)

/** Die gemerkte Ansicht, falls es sie auf diesem Bildschirm gibt, sonst die Vorgabe. */
function shownViewOf(area: Area): View {
  const narrow = isNarrowScreen()
  const view = preference[area]
  return viewShownOn(area, view, narrow) ? view : defaultViewOf(area, narrow)
}

export function useViewPreference() {
  return {
    /** Die zuletzt benutzte Ansicht eines Bereichs (auf dem Handy nie das Kanban). */
    viewOf: (area: Area): View => shownViewOf(area),
    /** Das Ziel für einen Seitenleisten-Eintrag. */
    routeNameFor: (area: Area): string => `${area}-${shownViewOf(area)}`,
    remember: (area: Area, view: View): void => {
      if (!isViewOf(area, view)) return
      // Am Handy landet ein gemerktes Kanban in der Liste (Umleitung): das
      // überschreibt die Wahl vom breiten Bildschirm nicht.
      const narrow = isNarrowScreen()
      const hidden = !viewShownOn(area, preference[area], narrow)
      if (narrow && hidden && view === defaultViewOf(area, narrow)) return
      preference[area] = view
    },
  }
}
