import { describe, expect, it } from 'vitest'
import {
  bridgeOnDelete,
  bridgeOnPurge,
  bridgeOnRestore,
  effectiveWait,
  type BridgeChange,
  type BridgeEdge,
  type BridgeTask,
} from './bridges.js'

/**
 * Ein kleiner Bestand, der wie der Dienst arbeitet: Er schreibt nur den
 * Unterschied und behält die Kanten Gelöschter. `show` nennt die Kanten
 * zwischen Lebenden, `A>C:50` heisst «C wartet auf A, dann 50 Minuten».
 */
function world(names: string, edges: string[]) {
  const tasks = new Map<string, BridgeTask>(
    [...names].map((id) => [id, { id, parentTaskId: 'eltern', deletedAt: null }]),
  )
  let kept = new Map<string, BridgeEdge>()
  let clock = 0
  const own = (text: string) => {
    const [, before, after, wait] = /^(\w)>(\w)(?::(\d+))?$/.exec(text)!
    kept.set(`${before}>${after}`, {
      taskId: after!,
      blockedByTaskId: before!,
      isOwn: true,
      ownWaitMinutes: wait ? Number(wait) : null,
      props: [],
    })
  }
  edges.forEach(own)
  const apply = (change: BridgeChange) => {
    kept = new Map(kept)
    for (const edge of change.upserts) kept.set(`${edge.blockedByTaskId}>${edge.taskId}`, edge)
    for (const gone of change.removals) kept.delete(`${gone.blockedByTaskId}>${gone.taskId}`)
  }
  const lists = () => [[...tasks.values()], [...kept.values()]] as const
  const self = {
    tasks,
    own,
    cut: (key: string) => kept.delete(key),
    /** Mehrere Namen: nacheinander, aber in derselben Transaktion (gleiche Zeit). */
    remove(ids: string, now = ++clock) {
      for (const id of ids) {
        tasks.get(id)!.deletedAt = new Date(now)
        apply(bridgeOnDelete(...lists(), id))
      }
      return self
    },
    restore(ids: string) {
      const back = [...ids].map((id) => ({ id, deletedAt: tasks.get(id)!.deletedAt! }))
      for (const id of ids) tasks.get(id)!.deletedAt = null
      apply(bridgeOnRestore(...lists(), back))
      return self
    },
    purge(id: string) {
      apply(bridgeOnPurge(...lists(), id))
      tasks.delete(id)
      kept = new Map(
        [...kept]
          .filter(([, edge]) => edge.taskId !== id && edge.blockedByTaskId !== id)
          .map(([key, edge]) => [
            key,
            {
              ...edge,
              props: edge.props.map((prop) =>
                prop.viaTaskId === id ? { ...prop, viaTaskId: null } : prop,
              ),
            },
          ]),
      )
      return self
    },
    show: () =>
      [...kept.entries()]
        .filter(
          ([, edge]) =>
            tasks.get(edge.taskId)?.deletedAt === null &&
            tasks.get(edge.blockedByTaskId)?.deletedAt === null,
        )
        .map(([key, edge]) => {
          const wait = effectiveWait(edge)
          return wait ? `${key}:${wait}` : key
        })
        .sort(),
    /** Alles, was der Nutzer nicht selbst gesetzt hat. */
    bridged: () => [...kept.values()].filter((edge) => !edge.isOwn || edge.props.length > 0).length,
  }
  return self
}

const chain = () => world('ABCD', ['A>B:50', 'B>C:120', 'C>D'])

function permutations(text: string): string[] {
  if (text.length < 2) return [text]
  return [...text].flatMap((first, index) =>
    permutations(text.slice(0, index) + text.slice(index + 1)).map((rest) => first + rest),
  )
}

describe('bridgeOnDelete', () => {
  it('verbindet Vorgänger und Nachfolger, die Wartezeit des Vorgängers geht mit', () => {
    expect(chain().remove('B').show()).toEqual(['A>C:50', 'C>D'])
    expect(chain().remove('B').remove('C').show()).toEqual(['A>D:50'])
  })

  it('ohne Vorgänger oder ohne Nachfolger gibt es nichts zu verbinden', () => {
    expect(chain().remove('A').show()).toEqual(['B>C:120', 'C>D'])
    expect(chain().remove('D').show()).toEqual(['A>B:50', 'B>C:120'])
  })

  it('jeder Vorgänger mit jedem Nachfolger', () => {
    const steps = world('ABXCD', ['A>X:10', 'B>X', 'X>C', 'X>D:99'])
    expect(steps.remove('X').show()).toEqual(['A>C:10', 'A>D:10', 'B>C', 'B>D'])
  })

  it('nur unter derselben Elternaufgabe, auf der obersten Ebene nie', () => {
    const foreign = chain()
    foreign.tasks.get('A')!.parentTaskId = 'andere'
    expect(foreign.remove('B').show()).toEqual(['C>D'])
    const top = chain()
    for (const task of top.tasks.values()) task.parentTaskId = null
    expect(top.remove('B').show()).toEqual(['C>D'])
  })

  it('an einer eigenen Kante steigt die Wartezeit höchstens', () => {
    const longer = world('ABC', ['A>B:50', 'B>C', 'A>C:120'])
    expect(longer.remove('B').show()).toEqual(['A>C:120'])
    expect(longer.restore('B').show()).toEqual(['A>B:50', 'A>C:120', 'B>C'])
    const shorter = world('ABC', ['A>B:120', 'B>C', 'A>C:50'])
    expect(shorter.remove('B').show()).toEqual(['A>C:120'])
    expect(shorter.restore('B').show()).toEqual(['A>B:120', 'A>C:50', 'B>C'])
  })
})

describe('bridgeOnRestore', () => {
  const original = ['A>B:50', 'B>C:120', 'C>D']

  it('B und C gelöscht, nur einer zurück', () => {
    expect(chain().remove('B').remove('C').restore('B').show()).toEqual(['A>B:50', 'B>D:120'])
    expect(chain().remove('B').remove('C').restore('C').show()).toEqual(['A>C:50', 'C>D'])
    expect(chain().remove('C').remove('B').restore('C').show()).toEqual(['A>C:50', 'C>D'])
    expect(chain().remove('C').remove('B').restore('B').show()).toEqual(['A>B:50', 'B>D:120'])
  })

  it('in jeder Reihenfolge gelöscht und zurückgeholt bleibt kein Rest', () => {
    for (const out of permutations('ABCD')) {
      for (const back of permutations('ABCD')) {
        const steps = chain()
        for (const id of out) steps.remove(id)
        for (const id of back) steps.restore(id)
        expect(steps.show(), `${out} / ${back}`).toEqual(original)
        expect(steps.bridged(), `${out} / ${back}`).toBe(0)
      }
    }
  })

  it('auch wenn alle in einer Transaktion gingen oder kommen', () => {
    for (const ids of permutations('BCD')) {
      expect(chain().remove(ids).restore('BCD').show()).toEqual(original)
      const steps = world('ABCDE', ['A>B', 'B>C', 'C>D', 'D>E']).remove(ids)
      expect(steps.show()).toEqual(['A>E'])
      expect(steps.restore('B').show()).toEqual(['A>B', 'B>E'])
      expect(steps.restore('D').show()).toEqual(['A>B', 'B>D', 'D>E'])
      expect(steps.restore('C').show()).toEqual(['A>B', 'B>C', 'C>D', 'D>E'])
      expect(steps.bridged()).toBe(0)
    }
  })

  it('die Hand des Nutzers gewinnt: übernommen, geändert, entfernt', () => {
    const claimed = chain().remove('B')
    claimed.own('A>C:30')
    expect(claimed.restore('B').show()).toEqual(['A>B:50', 'A>C:30', 'B>C:120', 'C>D'])
    const cut = chain().remove('B')
    cut.cut('A>C')
    expect(cut.show()).toEqual(['C>D'])
    expect(cut.restore('B').show()).toEqual(original)
  })

  it('eine entfernte Überbrückung entsteht auch über Umwege nicht neu', () => {
    const steps = chain().remove('B')
    steps.cut('A>C')
    expect(steps.remove('D').restore('D').show()).toEqual(['C>D'])
  })

  it('eine Stütze fällt mit der Kante, auf der sie ruht', () => {
    const steps = chain().remove('B').remove('C')
    expect(steps.show()).toEqual(['A>D:50'])
    // A>C steht nur dank B; kommt B zurück, trägt es auch A>D nicht mehr.
    expect(steps.restore('B').show()).not.toContain('A>D:50')
  })
})

describe('bridgeOnPurge', () => {
  it('endgültig gelöscht bleibt die Überbrückung für immer', () => {
    const steps = chain().remove('B').purge('B')
    expect(steps.show()).toEqual(['A>C:50', 'C>D'])
    expect(steps.remove('C').restore('C').show()).toEqual(['A>C:50', 'C>D'])
  })

  it('bringt eine vom Nutzer entfernte Überbrückung nicht zurück', () => {
    const steps = chain().remove('B')
    steps.cut('A>C')
    expect(steps.remove('A').purge('B').restore('A').show()).toEqual(['C>D'])
  })

  it('holt den Anschluss für einen Nachbarn nach, der noch im Papierkorb liegt', () => {
    expect(chain().remove('C').remove('B').purge('B').restore('C').show()).toEqual([
      'A>C:50',
      // Hingenommen (18): doppelt neben A>C>D, ändert aber nichts.
      'A>D:50',
      'C>D',
    ])
    expect(chain().remove('B').remove('C').purge('C').restore('B').show()).toEqual([
      'A>B:50',
      'A>D:50',
      'B>D:120',
    ])
  })
})
