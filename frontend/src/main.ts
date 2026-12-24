import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { setSessionLostHandler } from './api/client'
import './assets/main.css'
import { registerAppUpdate } from './composables/useAppUpdate'
import { clearCacheOnPersonChange } from './lib/person-cache'
import { router } from './router'
import { useSessionStore } from './stores/session'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Zwischen Desktop und Handy synchronisiert spaeter SSE. Das
      // Nachladen beim Zurueckkehren zum Tab bleibt als Sicherheitsnetz,
      // falls die Verbindung zwischenzeitlich abgerissen war.
      refetchOnWindowFocus: true,
      staleTime: 30_000,
      retry: (failureCount, error) =>
        failureCount < 2 && !(error instanceof Error && error.name === 'ApiError'),
    },
  },
})

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
app.use(VueQueryPlugin, { queryClient })
clearCacheOnPersonChange(useSessionStore(pinia), queryClient)

// Der API-Client kennt den Store nicht; er meldet nur, dass die Sitzung
// endgueltig verloren ist.
setSessionLostHandler(() => {
  const session = useSessionStore()
  session.sessionLost()

  // Beim Start nicht selbst umleiten: die erste Pruefung der Sitzung laeuft
  // INNERHALB des Navigations-Guards, und der kennt das eigentliche Ziel --
  // dieser Handler kennt nur die Startadresse. Wer hier umleitet, ersetzt
  // jeden Tieflink durch ein nacktes /anmelden und verliert das Ziel.
  if (session.initializing) return

  const current = router.currentRoute.value
  if (current.meta.public) return
  void router.push({
    name: 'anmelden',
    query: current.fullPath === '/' ? {} : { weiter: current.fullPath },
  })
})

app.use(router)
app.mount('#app')
registerAppUpdate()
