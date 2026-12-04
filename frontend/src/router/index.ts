import { createRouter, createWebHistory } from 'vue-router'
import { useSessionStore } from '@/stores/session'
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
    return { name: session.isAuthenticated ? 'heute' : 'anmelden' }
  }

  if (!to.meta.public && !session.isAuthenticated) {
    // Ziel merken, damit nach der Anmeldung dort weitergegangen wird.
    return { name: 'anmelden', query: to.fullPath === '/' ? {} : { weiter: to.fullPath } }
  }

  if (to.name === 'anmelden' && session.isAuthenticated) {
    return { name: 'heute' }
  }

  return true
})

router.afterEach((to) => {
  const title = typeof to.meta.title === 'string' ? to.meta.title : null
  document.title = title ? `${title} · Planner` : 'Planner'
})
