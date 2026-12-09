import type { CurrentUser } from '@planner/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api, toApiError } from '@/api/client'

/**
 * Anmeldezustand.
 *
 * Bewusst ein Pinia-Store und keine TanStack-Query-Abfrage: der Router muss
 * beim Navigieren synchron wissen, ob jemand angemeldet ist, und Query hätte
 * dafür immer erst einen Ladezustand.
 */
export const useSessionStore = defineStore('session', () => {
  const user = ref<CurrentUser | null>(null)
  const needsSetup = ref<boolean | null>(null)
  /** Solange true, ist noch unklar, ob eine Sitzung besteht. */
  const initializing = ref(true)
  /** Gesetzt, wenn der Server beim Start nicht erreichbar war. */
  const unreachable = ref(false)

  const isAuthenticated = computed(() => user.value !== null)

  /**
   * Einmaliger Start: Einrichtungsstand und bestehende Sitzung ermitteln.
   *
   * `/auth/me` mit 401 ist hier der Normalfall und kein Fehler — es bedeutet
   * schlicht „nicht angemeldet".
   *
   * Ein *nicht erreichbarer* Server ist dagegen etwas anderes und darf nicht
   * als „nicht eingerichtet" oder „nicht angemeldet" durchgehen: sonst landet
   * der Benutzer bei einem kurzen Aussetzer auf der Anmeldeseite, obwohl seine
   * Sitzung völlig in Ordnung ist. In der Entwicklung passiert genau das,
   * wenn der Vite-Server vor der API bereit ist.
   */
  async function initialize(): Promise<void> {
    initializing.value = true
    unreachable.value = false
    try {
      const status = await fetchSetupStatus()
      if (status === null) {
        unreachable.value = true
        return
      }

      needsSetup.value = status
      if (status) {
        user.value = null
        return
      }

      const me = await fetchMe()
      if (me === 'unreachable') {
        unreachable.value = true
        return
      }
      user.value = me
    } finally {
      initializing.value = false
    }
  }

  /**
   * Liefert den Einrichtungsstand, `null` wenn der Server nicht erreichbar ist.
   *
   * Ein Versuch wird wiederholt: beim Kaltstart ist die API regelmässig ein
   * bis zwei Sekunden später bereit als der Entwicklungsserver.
   */
  async function fetchSetupStatus(attempt = 0): Promise<boolean | null> {
    try {
      const { data, response } = await api.GET('/api/v1/auth/setup-status')
      if (data) return data.needsSetup
      // 5xx heisst: der Server antwortet nicht sinnvoll, nicht „nicht eingerichtet".
      if (response.status >= 500 && attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)))
        return fetchSetupStatus(attempt + 1)
      }
      return null
    } catch {
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)))
        return fetchSetupStatus(attempt + 1)
      }
      return null
    }
  }

  /**
   * Der angemeldete Benutzer, `null` bei 401 (nicht angemeldet), `'unreachable'`
   * wenn der Server nicht sinnvoll antwortet (5xx, Netz) – etwa während eines
   * Neustarts oder Updates. Wie oben mit bis zu drei Wiederholungen.
   */
  async function fetchMe(attempt = 0): Promise<CurrentUser | null | 'unreachable'> {
    let status: number | null
    try {
      const { data, response } = await api.GET('/api/v1/auth/me')
      if (data) return data
      status = response.status
    } catch {
      status = null
    }
    if (status !== null && status < 500) return null
    if (attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)))
      return fetchMe(attempt + 1)
    }
    return 'unreachable'
  }

  async function login(email: string, password: string): Promise<void> {
    const { data, error, response } = await api.POST('/api/v1/auth/login', {
      body: { email, password },
    })
    if (error || !data) throw toApiError(response.status, error)
    user.value = data
    needsSetup.value = false
  }

  async function setup(input: {
    email: string
    password: string
    displayName: string
  }): Promise<void> {
    const { data, error, response } = await api.POST('/api/v1/auth/setup', { body: input })
    if (error || !data) throw toApiError(response.status, error)
    user.value = data
    needsSetup.value = false
  }

  async function redeemInvitation(input: {
    token: string
    email: string
    password: string
    displayName: string
  }): Promise<void> {
    const { data, error, response } = await api.POST('/api/v1/auth/invitations/redeem', {
      body: input,
    })
    if (error || !data) throw toApiError(response.status, error)
    user.value = data
    needsSetup.value = false
  }

  async function logout(): Promise<void> {
    await api.POST('/api/v1/auth/logout')
    user.value = null
  }

  /** Wird vom API-Client gerufen, wenn die Erneuerung endgültig scheitert. */
  function sessionLost(): void {
    user.value = null
  }

  return {
    user,
    needsSetup,
    initializing,
    unreachable,
    isAuthenticated,
    initialize,
    login,
    setup,
    redeemInvitation,
    logout,
    sessionLost,
  }
})
