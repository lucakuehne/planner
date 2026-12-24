import { createRouter, createWebHistory } from 'vue-router'
import { resumeScrollLock, suspendScrollLockForNavigation } from '@/composables/useScrollLock'
import { tagQueryGuard } from '@/lib/features'
import { useSessionStore } from '@/stores/session'
import { isNarrowScreen, narrowViewRedirect } from './routes'
import { routes } from './table'

/**
 * Der Router selbst — die Routentabelle steht in `table.ts`.
 *
 * Getrennt, damit die Tabelle samt ihrer Weiterleitungen ohne Browser
 * prüfbar ist: alte Lesezeichen still ins Leere laufen zu lassen ist genau
 * die Art Fehler, die man sonst erst Wochen später bemerkt.
 */
export const router = createRouter({
  history: createWebHistory(),
  routes,
  // Bleibt stehen, wenn sich nur die Abfrage ändert. Sonst spränge die Seite
  // bei jedem Buchstaben im Suchfeld nach oben — der Filter-Watcher schreibt
  // die Adresse bei jeder Änderung zurück, und `saved` ist nur beim
  // Zurück-Knopf gesetzt.
  scrollBehavior: (to, from, saved) => {
    // Auf «Neu erfassen» ändert sich nur die Abfrage (Art, offene Details):
    // nie springen. Die Scroll-Sperre der Details stellt die Position selbst her.
    if (to.name === 'erfassen' && from.name === 'erfassen') return false
    if (saved) return saved
    // „Tags verwalten" in der Seitenleiste springt in den Abschnitt der
    // Einstellungen, statt die lange Seite oben zu öffnen.
    if (to.hash) return { el: to.hash, top: 16 }
    if (to.name === from.name) return false
    return { top: 0 }
  },
})

router.beforeEach(async (to) => {
  const session = useSessionStore()

  // Beim ersten Aufruf steht noch nicht fest, ob eine Sitzung besteht.
  if (session.initializing) await session.initialize()

  // Ist der Server nicht erreichbar, bleibt die Navigation stehen. Eine
  // Umleitung zur Anmeldung waere hier eine Falschaussage: ueber den
  // Anmeldezustand ist schlicht nichts bekannt.
  if (session.unreachable) return true

  // Solange kein Benutzer existiert, führt jeder Weg in die Einrichtung.
  if (session.needsSetup && to.name !== 'einrichtung') {
    return { name: 'einrichtung' }
  }
  if (!session.needsSetup && to.name === 'einrichtung') {
    return { name: session.isAuthenticated ? 'aktuell' : 'anmelden' }
  }

  if (!to.meta.public && !session.isAuthenticated) {
    // Ziel merken, damit nach der Anmeldung dort weitergegangen wird.
    return { name: 'anmelden', query: to.fullPath === '/' ? {} : { weiter: to.fullPath } }
  }

  if (to.name === 'anmelden' && session.isAuthenticated) {
    return { name: 'aktuell' }
  }

  return true
})

// Ohne Tags in der Oberfläche fällt ein Tag-Filter aus alten Adressen weg
// (`lib/features.ts`) — er wäre sonst unsichtbar wirksam. Der Hash bleibt.
router.beforeEach(tagQueryGuard)

// Auf dem Handy gibt es das Kanban der Aufgaben nicht (`NARROW_HIDDEN_VIEWS`):
// Lesezeichen, die PWA und gemerkte Links führen dort in die Liste.
router.beforeEach((to) => {
  const target = narrowViewRedirect(to.meta, isNarrowScreen())
  return target ? { name: target, query: to.query, hash: to.hash, replace: true } : true
})

// Ein Fenster kann über einen Seitenwechsel offen bleiben (Android-Zurück,
// Meldung «Prüfen», Link aus einem Dialog). Die Scroll-Sperre löst sich
// vorher, damit der Router die echte Position der alten Seite merkt und die
// neue setzen kann (`docs/spec-erfassen.md`, 10.2). `?karte=` derselben
// Seite ist kein Wechsel.
router.beforeEach((to, from) => {
  if (to.path !== from.path) suspendScrollLockForNavigation()
  return true
})

router.afterEach((to, _from, failure) => {
  if (failure) resumeScrollLock()
  const title = typeof to.meta.title === 'string' ? to.meta.title : null
  document.title = title ? `${title} · Planner` : 'Planner'
})
