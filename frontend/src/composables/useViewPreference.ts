import { reactive, watch } from 'vue'
import {
  defaultViewOf,
  isArea,
  isViewOf,
  storedViewOf,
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
 */
const STORAGE_KEY = 'planner.ansicht'

const preference = reactive<Record<Area, View>>({
  aufgaben: defaultViewOf('aufgaben'),
  termine: defaultViewOf('termine'),
})

// Zugriff auf den Speicher kann werfen — privates Fenster, blockierte
// Website-Daten. Die Anwendung muss auch dann vollständig funktionieren.
try {
  const stored: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}')
  if (stored && typeof stored === 'object') {
    for (const [area, value] of Object.entries(stored as Record<string, unknown>)) {
      if (!isArea(area)) continue
      // Ein gespeicherter Wert kann veraltet sein, wenn ein Bereich eine
      // Ansicht verliert. „termine-liste" gibt es nicht mehr, und ein Link
      // dorthin führte ins Leere; „planen" ist im Kalender aufgegangen.
      const view = storedViewOf(area, value)
      if (view) preference[area] = view
    }
  }
} catch {
  // Vorgabewerte bleiben stehen.
}

watch(
  preference,
  (next) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Nicht schreibbar: die Vorliebe gilt dann nur für diese Sitzung.
    }
  },
  { deep: true },
)

export function useViewPreference() {
  return {
    /** Die zuletzt benutzte Ansicht eines Bereichs. */
    viewOf: (area: Area): View => preference[area],
    /** Das Ziel für einen Seitenleisten-Eintrag. */
    routeNameFor: (area: Area): string => `${area}-${preference[area]}`,
    remember: (area: Area, view: View): void => {
      if (isViewOf(area, view)) preference[area] = view
    },
  }
}
