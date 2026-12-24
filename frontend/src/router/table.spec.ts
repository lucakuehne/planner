import { createMemoryHistory, createRouter, type RouteRecordRaw } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'
import { routes } from './table'
import {
  defaultViewOf,
  narrowViewRedirect,
  storedViewOf,
  viewsShownOn,
  VIEWS_BY_AREA,
} from './routes'

/**
 * Die Routentabelle.
 *
 * Geprueft wird hier genau das, was sonst still scheitert: eine Weiterleitung,
 * die ins Leere zeigt, oder ein fehlendes `meta.art`. Beides erzeugt keinen
 * Fehler beim Uebersetzen — es erzeugt eine Seitenleiste, deren Eintraege
 * markiert sind, aber den falschen Inhalt oeffnen.
 *
 * `createMemoryHistory` braucht keinen Browser. Fuer Weiterleitungen genuegt
 * `resolve()` allerdings nicht — es liefert den getroffenen Eintrag, folgt der
 * Weiterleitung aber nicht. Die wird erst beim Navigieren angewandt, also wird
 * hier auch wirklich navigiert.
 */

/**
 * Die echten Ansichten werden durch Platzhalter ersetzt.
 *
 * Geprueft wird die Tabelle, nicht die Anwendung: wuerde hier jede Ansicht
 * tatsaechlich geladen, hinge der Test an TanStack Query, am API-Client und am
 * Sitzungsspeicher — und er schluege aus Gruenden fehl, die mit Routen nichts
 * zu tun haben.
 */
const STUB = { render: () => null }

function withStubs(records: RouteRecordRaw[]): RouteRecordRaw[] {
  return records.map((record) => {
    const next: Record<string, unknown> = { ...record }
    if ('component' in record && record.component) next.component = STUB
    if (record.children) next.children = withStubs(record.children)
    return next as unknown as RouteRecordRaw
  })
}

const router = createRouter({ history: createMemoryHistory(), routes: withStubs(routes) })

/** Wohin eine Adresse tatsaechlich fuehrt — Weiterleitungen eingerechnet. */
async function landet(path: string) {
  await router.push(path)
  return router.currentRoute.value
}

describe('Bereichsrouten', () => {
  it('legt fuer jede Ansicht eines Bereichs genau eine Route an', () => {
    for (const [art, ansichten] of Object.entries(VIEWS_BY_AREA)) {
      for (const ansicht of ansichten) {
        const resolved = router.resolve(`/${art}/${ansicht}`)
        expect(resolved.name, `${art}/${ansicht}`).toBe(`${art}-${ansicht}`)
        expect(resolved.meta.art, `${art}/${ansicht}`).toBe(art)
        expect(resolved.meta.ansicht, `${art}/${ansicht}`).toBe(ansicht)
      }
    }
  })

  it('gibt Aufgaben drei Ansichten und Terminen Liste und Kalender', () => {
    expect(VIEWS_BY_AREA.aufgaben).toEqual(['liste', 'kanban', 'kalender'])
    expect(VIEWS_BY_AREA.termine).toEqual(['liste', 'kalender'])
  })

  it('zeigt die Terminliste mit eigener Komponente, nicht mit der Aufgabenliste', () => {
    const komponente = (name: string) => {
      const shell = routes.find((record) => record.path === '/')!
      return (shell.children!.find((record) => record.name === name) as { component: unknown })
        .component
    }
    expect(komponente('termine-liste')).not.toBe(komponente('aufgaben-liste'))
  })

  it('waehlt die Vorgabe der Termine je Geraet: Liste am Handy, Kalender am Computer', () => {
    expect(defaultViewOf('termine', true)).toBe('liste')
    expect(defaultViewOf('termine', false)).toBe('kalender')
    expect(defaultViewOf('aufgaben', true)).toBe('liste')
    expect(defaultViewOf('aufgaben', false)).toBe('liste')
  })

  it('nennt die Ansicht im Titel — ausser wo es nur eine gibt', () => {
    expect(router.resolve('/aufgaben/liste').meta.title).toBe('Aufgaben · Liste')
    expect(router.resolve('/aufgaben/kanban').meta.title).toBe('Aufgaben · Kanban')
    expect(router.resolve('/aufgaben/kalender').meta.title).toBe('Aufgaben · Kalender')
    expect(router.resolve('/termine/kalender').meta.title).toBe('Termine · Kalender')
    expect(router.resolve('/termine/liste').meta.title).toBe('Termine · Liste')
  })

  it('fuehrt die Bereichswurzel in die Vorgabeansicht', async () => {
    expect((await landet('/aufgaben')).name).toBe('aufgaben-liste')
    // In Node gibt es kein Fenster: das gilt als breiter Bildschirm.
    expect((await landet('/termine')).name).toBe('termine-kalender')
  })

  it('fuehrt die Terminwurzel am Handy in die Liste', async () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) })
    try {
      expect((await landet('/termine?datum=2026-12-01')).name).toBe('termine-liste')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('nimmt den Filter in die Bereichswurzel mit', async () => {
    const ziel = await landet('/termine?tag=abc&raster=monat')
    expect(ziel.name).toBe('termine-kalender')
    expect(ziel.query).toEqual({ tag: 'abc', raster: 'monat' })
  })

  it('markiert keine Route als oeffentlich, die es nicht sein darf', () => {
    for (const path of [
      '/aufgaben/liste',
      '/aufgaben/kanban',
      '/termine/kalender',
      '/papierkorb',
    ]) {
      expect(router.resolve(path).meta.public, path).toBeFalsy()
    }
  })
})

describe('abgeschaffte Ansichten', () => {
  // Solche Adressen stecken in Lesezeichen und im `?weiter=` offener
  // Anmeldevorgaenge.
  it('fuehrt eine Ansicht, die es im Bereich nicht gibt, auf dessen Vorgabe', async () => {
    const kanban = await landet('/termine/kanban?datum=2026-12-01')
    expect(kanban.name).toBe('termine-kalender')
    expect(kanban.query).toEqual({ datum: '2026-12-01' })

    expect((await landet('/termine/planen')).name).toBe('termine-kalender')
  })

  it('fuehrt /termine/liste wieder in die Terminliste', async () => {
    // Bis 12.2026 eine Umleitung in den Kalender; jetzt gibt es die Liste wieder.
    expect((await landet('/termine/liste')).name).toBe('termine-liste')
  })

  it('laesst keine davon auf der Nicht-gefunden-Seite landen', async () => {
    for (const path of [
      '/termine/liste',
      '/termine/kanban',
      '/termine/planen',
      '/aufgaben/planen',
    ]) {
      expect((await landet(path)).name, path).not.toBe('nicht-gefunden')
    }
  })
})

describe('Planen im Kalender', () => {
  // „Planen" ist im Aufgaben-Kalender aufgegangen. Die Ansicht zeigte immer
  // eine Woche — im Monat der Kalender-Vorgabe liesse sich nichts einplanen.
  it('fuehrt /aufgaben/planen in die Woche des Aufgaben-Kalenders', async () => {
    const ziel = await landet('/aufgaben/planen?tag=abc&datum=2026-12-01')
    expect(ziel.name).toBe('aufgaben-kalender')
    expect(ziel.query).toEqual({ tag: 'abc', datum: '2026-12-01', raster: 'woche' })
  })

  it('laesst ein ausdrueckliches Raster stehen', async () => {
    const ziel = await landet('/aufgaben/planen?raster=tag')
    expect(ziel.name).toBe('aufgaben-kalender')
    expect(ziel.query).toEqual({ raster: 'tag' })
  })

  it('macht aus einer gespeicherten Ansicht „planen" den Kalender', () => {
    expect(storedViewOf('aufgaben', 'planen')).toBe('kalender')
    // Termine hatten nie „Planen"; dort bleibt es bei der Vorgabe.
    expect(storedViewOf('termine', 'planen')).toBe('kalender')
    expect(storedViewOf('aufgaben', 'kanban')).toBe('kanban')
    expect(storedViewOf('termine', 'liste')).toBe('liste')
    expect(storedViewOf('termine', 'kanban')).toBeNull()
    expect(storedViewOf('aufgaben', 'gibtesnicht')).toBeNull()
    expect(storedViewOf('aufgaben', 42)).toBeNull()
  })
})

describe('alte Adressen', () => {
  it('uebersetzt /liste samt ?art= in den passenden Bereich', async () => {
    const termine = await landet('/liste?art=termine&zeit=alle')
    // Am Computer (in Node: kein Fenster) ist der Kalender die Vorgabe.
    expect(termine.name).toBe('termine-kalender')
    // `art` hat ausgedient und darf nicht als toter Parameter zurueckbleiben.
    expect(termine.query).toEqual({ zeit: 'alle' })

    const aufgaben = await landet('/liste?tag=abc&sort=priority')
    expect(aufgaben.name).toBe('aufgaben-liste')
    expect(aufgaben.query).toEqual({ tag: 'abc', sort: 'priority' })
  })

  it('fuehrt /kalender in den Terminkalender', async () => {
    const ziel = await landet('/kalender?tag=abc')
    expect(ziel.name).toBe('termine-kalender')
    expect(ziel.query).toEqual({ tag: 'abc' })
  })

  it('laesst keine alte Adresse auf der Nicht-gefunden-Seite landen', async () => {
    for (const path of ['/liste', '/kalender', '/aufgaben', '/termine']) {
      expect((await landet(path)).name, path).not.toBe('nicht-gefunden')
    }
  })
})

describe('Besorgen', () => {
  it('zeigt unter /besorgen nur noch die Einkaufsliste, ohne Reiter-Prop', () => {
    const liste = router.resolve('/besorgen')
    expect(liste.name).toBe('besorgen')
    expect(liste.meta.title).toBe('Besorgen')
    expect(liste.params).toEqual({})
    expect(router.resolve({ name: 'besorgen' }).fullPath).toBe('/besorgen')
    const match = liste.matched[liste.matched.length - 1]!
    expect(match.props.default).toBeFalsy()
  })

  it('leitet die alte Listenadresse auf /besorgen um, samt Abfrage', async () => {
    const ziel = await landet('/besorgen/liste?x=1')
    expect(ziel.name).toBe('besorgen')
    expect(ziel.fullPath).toBe('/besorgen?x=1')
  })

  it('oeffnet den Ladenmodus mit der Laden-Id', () => {
    const ziel = router.resolve('/besorgen/laden/abc-123')
    expect(ziel.name).toBe('besorgen-laden')
    expect(ziel.params.shopId).toBe('abc-123')
    expect(ziel.meta.title).toBe('Ladenmodus')
    expect(router.resolve({ name: 'besorgen-laden', params: { shopId: 'x' } }).fullPath).toBe(
      '/besorgen/laden/x',
    )
  })

  it('laesst fremde Reiter nicht durch', () => {
    expect(router.resolve('/besorgen/gibtesnicht').name).toBe('nicht-gefunden')
  })

  it('ist nicht oeffentlich', () => {
    for (const path of ['/besorgen', '/besorgen/laden/x']) {
      expect(router.resolve(path).meta.public, path).toBeFalsy()
    }
  })
})

describe('Sendungen', () => {
  it('sind ein eigener Bereich unter /sendungen', () => {
    const ziel = router.resolve('/sendungen')
    expect(ziel.name).toBe('sendungen')
    expect(ziel.meta.title).toBe('Sendungen')
    expect(ziel.meta.public).toBeFalsy()
    expect(ziel.meta.art).toBeUndefined()
    expect(router.resolve({ name: 'sendungen' }).fullPath).toBe('/sendungen')
  })

  it('leiten die alte Adresse /besorgen/sendungen weiter, samt ?status=', async () => {
    expect((await landet('/besorgen/sendungen')).fullPath).toBe('/sendungen')
    const ziel = await landet('/besorgen/sendungen?status=READY')
    expect(ziel.name).toBe('sendungen')
    expect(ziel.fullPath).toBe('/sendungen?status=READY')
  })

  it('tragen den Reiter in der Abfrage', () => {
    const ziel = router.resolve({ name: 'sendungen', query: { status: 'DONE' } })
    expect(ziel.fullPath).toBe('/sendungen?status=DONE')
  })

  it('sind auch nach der Weiterleitung nicht oeffentlich', async () => {
    expect((await landet('/besorgen/sendungen')).meta.public).toBeFalsy()
  })
})

describe('unveraenderte Routen', () => {
  it('behaelt die Namen, auf die andere Stellen zeigen', () => {
    expect(router.resolve('/').name).toBe('aktuell')
    expect(router.resolve('/anmelden').name).toBe('anmelden')
    expect(router.resolve('/einrichtung').name).toBe('einrichtung')
    expect(router.resolve('/papierkorb').name).toBe('papierkorb')
    expect(router.resolve('/einstellungen').name).toBe('einstellungen')
    expect(router.resolve('/einstellungen/einladungen').name).toBe('einladungen')
  })

  it('haelt die oeffentlichen Seiten oeffentlich', () => {
    for (const path of ['/anmelden', '/einrichtung', '/einladung/xyz', '/gibtesnicht']) {
      expect(router.resolve(path).meta.public, path).toBe(true)
    }
  })
})

describe('Sprachprobe', () => {
  it('gibt es nicht mehr (das Mikrofon steckt im Diktat)', () => {
    expect(router.getRoutes().some((route) => route.name === 'sprachprobe')).toBe(false)
    expect(router.resolve('/einstellungen/sprachprobe').name).not.toBe('sprachprobe')
  })
})

describe('Neu erfassen', () => {
  it('hat eine eigene Seite ohne Bodenleiste', () => {
    const ziel = router.resolve('/erfassen?art=diktat')
    expect(ziel.name).toBe('erfassen')
    expect(ziel.meta.title).toBe('Neu erfassen')
    expect(ziel.meta.vollseite).toBe(true)
    expect(ziel.meta.public).toBeFalsy()
    expect(ziel.query.art).toBe('diktat')
  })

  it('markiert sonst nur «Vervollständigen» als Vollseite', () => {
    const andere = router.getRoutes().filter((route) => route.meta.vollseite)
    expect(andere.map((route) => route.name)).toEqual(['erfassen', 'vervollstaendigen'])
  })
})

describe('Vervollständigen', () => {
  it('hat eine eigene Seite ohne Bodenleiste (Handy)', () => {
    const ziel = router.resolve('/vervollstaendigen')
    expect(ziel.name).toBe('vervollstaendigen')
    expect(ziel.meta.title).toBe('Vervollständigen')
    expect(ziel.meta.vollseite).toBe(true)
    expect(ziel.meta.public).toBeFalsy()
  })
})

describe('Kein Kanban am Handy (24.12.2026)', () => {
  it('blendet das Kanban der Aufgaben nur schmal aus', () => {
    expect(viewsShownOn('aufgaben', true)).toEqual(['liste', 'kalender'])
    expect(viewsShownOn('aufgaben', false)).toEqual(['liste', 'kanban', 'kalender'])
    expect(viewsShownOn('termine', true)).toEqual(['liste', 'kalender'])
  })

  it('leitet /aufgaben/kanban schmal in die Liste, breit nicht', () => {
    const kanban = router.resolve('/aufgaben/kanban')
    expect(kanban.name).toBe('aufgaben-kanban')
    expect(narrowViewRedirect(kanban.meta, true)).toBe('aufgaben-liste')
    expect(narrowViewRedirect(kanban.meta, false)).toBeNull()
    expect(narrowViewRedirect(router.resolve('/aufgaben/liste').meta, true)).toBeNull()
    expect(narrowViewRedirect(router.resolve('/termine/kalender').meta, true)).toBeNull()
    expect(narrowViewRedirect(router.resolve('/besorgen').meta, true)).toBeNull()
  })
})
