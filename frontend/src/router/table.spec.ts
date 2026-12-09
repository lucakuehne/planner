import { createMemoryHistory, createRouter, type RouteRecordRaw } from 'vue-router'
import { describe, expect, it } from 'vitest'
import { routes } from './table'
import { storedViewOf, VIEWS_BY_AREA } from './routes'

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

  it('gibt Aufgaben drei Ansichten und Terminen nur den Kalender', () => {
    expect(VIEWS_BY_AREA.aufgaben).toEqual(['liste', 'kanban', 'kalender'])
    expect(VIEWS_BY_AREA.termine).toEqual(['kalender'])
  })

  it('nennt die Ansicht im Titel — ausser wo es nur eine gibt', () => {
    expect(router.resolve('/aufgaben/liste').meta.title).toBe('Aufgaben · Liste')
    expect(router.resolve('/aufgaben/kanban').meta.title).toBe('Aufgaben · Kanban')
    expect(router.resolve('/aufgaben/kalender').meta.title).toBe('Aufgaben · Kalender')
    // Termine haben nur den Kalender; ein Zusatz unterschiede dort nichts.
    expect(router.resolve('/termine/kalender').meta.title).toBe('Termine')
  })

  it('fuehrt die Bereichswurzel in die Vorgabeansicht', async () => {
    expect((await landet('/aufgaben')).name).toBe('aufgaben-liste')
    expect((await landet('/termine')).name).toBe('termine-kalender')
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
  // Termine hatten kurzzeitig eine Liste. Solche Adressen stecken in
  // Lesezeichen und im `?weiter=` offener Anmeldevorgaenge.
  it('fuehrt eine Ansicht, die es im Bereich nicht gibt, auf dessen Vorgabe', async () => {
    const liste = await landet('/termine/liste?tag=abc')
    expect(liste.name).toBe('termine-kalender')
    expect(liste.query).toEqual({ tag: 'abc' })

    expect((await landet('/termine/kanban')).name).toBe('termine-kalender')
    expect((await landet('/termine/planen')).name).toBe('termine-kalender')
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
    expect(storedViewOf('termine', 'liste')).toBeNull()
    expect(storedViewOf('aufgaben', 'gibtesnicht')).toBeNull()
    expect(storedViewOf('aufgaben', 42)).toBeNull()
  })
})

describe('alte Adressen', () => {
  it('uebersetzt /liste samt ?art= in den passenden Bereich', async () => {
    const termine = await landet('/liste?art=termine&zeit=alle')
    // Termine haben keine Liste mehr — die Vorgabe ist der Kalender.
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
  it('fuehrt Liste und Sendungen unter demselben Namen', () => {
    // Gleicher Name heisst: die Shell haengt die Ansicht beim Reiterwechsel
    // nicht neu ein, und die Eingabe im Erfassungsfeld bleibt stehen.
    const liste = router.resolve('/besorgen')
    const sendungen = router.resolve('/besorgen/sendungen')
    expect(liste.name).toBe('besorgen')
    expect(sendungen.name).toBe('besorgen')
    expect(router.resolve('/besorgen/liste').name).toBe('besorgen')
    expect(sendungen.params.reiter).toBe('sendungen')
    expect(liste.meta.title).toBe('Besorgen')
  })

  it('reicht den Reiter als Prop durch, fehlend = Liste', () => {
    const record = (path: string) => {
      const resolved = router.resolve(path)
      const match = resolved.matched[resolved.matched.length - 1]!
      const props = match.props.default as (to: typeof resolved) => Record<string, unknown>
      return props(resolved)
    }
    expect(record('/besorgen')).toEqual({ reiter: 'liste' })
    expect(record('/besorgen/liste')).toEqual({ reiter: 'liste' })
    expect(record('/besorgen/sendungen')).toEqual({ reiter: 'sendungen' })
  })

  it('verlinkt den Sendungen-Reiter ueber den Namen', () => {
    const ziel = router.resolve({ name: 'besorgen', params: { reiter: 'sendungen' } })
    expect(ziel.fullPath).toBe('/besorgen/sendungen')
    expect(router.resolve({ name: 'besorgen' }).fullPath).toBe('/besorgen')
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
    for (const path of ['/besorgen', '/besorgen/sendungen', '/besorgen/laden/x']) {
      expect(router.resolve(path).meta.public, path).toBeFalsy()
    }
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

  it('markiert keine andere Seite als Vollseite', () => {
    const andere = router.getRoutes().filter((route) => route.meta.vollseite)
    expect(andere.map((route) => route.name)).toEqual(['erfassen'])
  })
})
