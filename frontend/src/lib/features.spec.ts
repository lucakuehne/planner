import { describe, expect, it } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { NEUTRAL_COLOR } from '@planner/shared'
import {
  entryColor,
  offeredFields,
  TAGS_ENABLED,
  tagQueryGuard,
  withoutTagChanges,
  withoutTagQuery,
} from './features'

describe('Tags ausgeblendet (12.2026)', () => {
  it('ist zurzeit aus', () => {
    expect(TAGS_ENABLED).toBe(false)
  })

  it('nimmt einen Tag-Filter aus alten Adressen und laesst den Rest stehen', () => {
    expect(withoutTagQuery({ tag: 'abc', q: 'Arzt', sort: 'priority' })).toEqual({
      q: 'Arzt',
      sort: 'priority',
    })
    expect(withoutTagQuery({ tag: 'abc', gruppe: 'tag' })).toEqual({})
    expect(withoutTagQuery({ gruppe: 'tag', erledigt: '1' })).toEqual({ erledigt: '1' })
  })

  it('aendert nichts, wo kein Tag in der Adresse steht', () => {
    // `null` heisst: keine Umleitung. Sonst liefe jede Navigation zweimal.
    expect(withoutTagQuery({})).toBeNull()
    expect(withoutTagQuery({ q: 'x', raster: 'tag' })).toBeNull()
    // Eine andere Gruppierung ist kein Tag-Filter.
    expect(withoutTagQuery({ gruppe: 'status' })).toBeNull()
  })

  it('laesst die Adresse in Ruhe, sobald Tags wieder sichtbar sind', () => {
    expect(withoutTagQuery({ tag: 'abc' }, true)).toBeNull()
  })

  it('bietet „Tags" in Regeln nicht mehr an — ausser eine Regel nutzt es schon', () => {
    const fields = [{ key: 'title' }, { key: 'tagIds' }, { key: 'priority' }]
    const keyOf = (field: { key: string }) => field.key

    expect(offeredFields(fields, keyOf).map(keyOf)).toEqual(['title', 'priority'])
    expect(offeredFields(fields, keyOf, ['tagIds']).map(keyOf)).toEqual([
      'title',
      'tagIds',
      'priority',
    ])
    expect(offeredFields(fields, keyOf, [], true).map(keyOf)).toEqual([
      'title',
      'tagIds',
      'priority',
    ])
  })

  it('zeichnet Eintraege ohne sichtbare Tags neutral, auch wenn der Server eine Tag-Farbe liefert', () => {
    expect(entryColor('#ff0000')).toBe(NEUTRAL_COLOR)
    expect(entryColor(null)).toBe(NEUTRAL_COLOR)
    expect(entryColor('#ff0000', true)).toBe('#ff0000')
    expect(entryColor(null, true)).toBe(NEUTRAL_COLOR)
  })

  it('nimmt Tag-Aenderungen aus dem Verlauf und laesst reine Tag-Eintraege ganz weg', () => {
    const entries = [
      { id: 'a', changes: [{ field: 'tagIds' }] },
      { id: 'b', changes: [{ field: 'title' }, { field: 'tagIds' }] },
      { id: 'c', changes: [] },
      { id: 'd', changes: [{ field: 'priority' }] },
    ]
    expect(withoutTagChanges(entries)).toEqual([
      { id: 'b', changes: [{ field: 'title' }] },
      { id: 'c', changes: [] },
      { id: 'd', changes: [{ field: 'priority' }] },
    ])
    expect(withoutTagChanges(entries, true)).toEqual(entries)
  })

  it('bereinigt alte Adressen am Router und ersetzt den Verlaufseintrag', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pfad(.*)*', component: { render: () => null } }],
    })
    router.beforeEach(tagQueryGuard)

    await router.push('/aufgaben/liste?tag=x&gruppe=tag&q=a#oben')
    expect(router.currentRoute.value.fullPath).toBe('/aufgaben/liste?q=a#oben')

    // «Zurück» führt auf die Seite davor — weder auf die Adresse mit
    // Tag-Filter noch eine Seite zu weit.
    await router.push('/aktuell')
    await router.push('/termine/liste?tag=y')
    expect(router.currentRoute.value.fullPath).toBe('/termine/liste')
    router.back()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(router.currentRoute.value.fullPath).toBe('/aktuell')

    await router.push('/termine/kalender?raster=tag')
    expect(router.currentRoute.value.fullPath).toBe('/termine/kalender?raster=tag')
  })
})
