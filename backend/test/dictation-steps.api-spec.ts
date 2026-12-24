import { randomUUID } from 'node:crypto'
import {
  EMPTY_CHANGE_VALUES,
  type DictationChangeDraft,
  type DictationChangeValues,
  type DictationTargetCandidate,
} from '@planner/shared'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  commitOk,
  enableFakeDictation,
  duplicatesOk,
  fixDictationClock,
  messreiheCase,
  messreiheReply,
  parse,
  parseBody,
  parseOk,
  taskDraft,
} from './dictation-helpers'
import { changeEntry, entriesReply, type FakeAnthropic } from './fake-anthropic'
import {
  createFirstUser,
  createShop,
  createTag,
  createTask as createPlainTask,
  inviteUser,
  type TestUser,
} from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Unteraufgaben im Diktat (`steps`): neue Aufgabe mit Punkten, Punkte zu einer
 * bestehenden Aufgabe, eine Ebene, nichts doppelt, Rückgängig, Mandant. Kein
 * Netz: Antworten der KI kommen aus dem falschen `fetch`.
 */
let harness: ApiHarness
let anthropic: FakeAnthropic
let luca: TestUser

beforeAll(async () => {
  anthropic = enableFakeDictation()
  fixDictationClock()
  harness = await startApiHarness()
}, 180_000)

afterAll(async () => {
  await harness?.stop()
})

beforeEach(async () => {
  fixDictationClock()
  await harness.reset()
  anthropic.reset()
  luca = await createFirstUser(harness)
})

afterEach(() => {
  expect(anthropic.unexpectedCalls).toBe(0)
})

async function ok(response: Promise<{ status: number; body: any }>): Promise<any> {
  const result = await response
  expect([200, 201, 204], JSON.stringify(result.body)).toContain(result.status)
  return result.body
}

/** Eine Aufgabe, auch als Unteraufgabe. */
const createTask = (user: TestUser, input: { title: string; parentTaskId?: string }) =>
  createPlainTask(user, input)

const subtasks = (id: string): Promise<any[]> => ok(luca.client.get(`/tasks/${id}/subtasks`))
const titles = async (id: string) => (await subtasks(id)).map((task) => task.title)

async function candidate(title: string, targetId: string): Promise<DictationTargetCandidate> {
  const { results } = await ok(
    luca.client.post('/capture/dictation/targets', {
      entries: [
        {
          entryId: randomUUID(),
          op: 'UPDATE',
          targetKind: 'TASK',
          query: { title, day: null, dayFlexible: false, time: null, shop: null },
          targetId,
          ready: false,
        },
      ],
    }),
  )
  return results[0].candidates.find((c: DictationTargetCandidate) => c.entityId === targetId)
}

function card(
  chosen: DictationTargetCandidate,
  changes: Partial<DictationChangeValues>,
): DictationChangeDraft {
  return {
    kind: 'CHANGE',
    title: chosen.before.title,
    fragment: 'erfunden',
    flags: [],
    hints: [],
    duplicate: null,
    op: 'UPDATE',
    targetKind: 'TASK',
    query: { title: chosen.before.title, day: null, dayFlexible: false, time: null, shop: null },
    candidates: [chosen],
    targetState: 'FOUND',
    targetId: chosen.entityId,
    changes: { ...EMPTY_CHANGE_VALUES, ...changes },
  }
}

/** Punkte an eine Aufgabe hängen, wie die Karte es sendet. */
async function append(id: string, title: string, steps: string[], more = {}): Promise<any> {
  const entryId = randomUUID()
  const draft = card(await candidate(title, id), { steps, ...more })
  const [result] = await commitOk(luca, [{ entryId, draft }])
  return { ...result, entryId, draft }
}

async function undo(entryId: string): Promise<any> {
  const { results } = await ok(luca.client.post('/capture/dictation/undo', { entryIds: [entryId] }))
  return results[0]
}

describe('Neue Aufgabe mit Unteraufgaben', () => {
  it('aufteilen und übernehmen: eine Aufgabe, drei Punkte in Reihenfolge, idempotent', async () => {
    anthropic.reply(
      entriesReply([
        {
          kind: 'TASK',
          title: 'Ferien vorbereiten',
          steps: ['Pass prüfen', 'Koffer packen', 'Katze organisieren'],
        },
      ]),
    )
    const { cards } = await parseOk(luca, parseBody('Ferien vorbereiten: Pass, Koffer, Katze'))
    expect(cards).toHaveLength(1)
    const tag = await createTag(luca, { name: 'Reise' })
    const entry = { entryId: cards[0].entryId, draft: { ...cards[0].draft, tagIds: [tag] } }
    const [first] = await commitOk(luca, [entry])
    expect(first).toMatchObject({ status: 'CREATED', kind: 'TASK' })
    const [again] = await commitOk(luca, [entry])
    expect(again.id).toBe(first.id)

    const points = await subtasks(first.id)
    expect(points.map((t) => t.title)).toEqual([
      'Pass prüfen',
      'Koffer packen',
      'Katze organisieren',
    ])
    expect(points.every((t) => t.parentTaskId === first.id && t.tagIds[0] === tag)).toBe(true)
    const all = await harness.dataSource.query(`SELECT id FROM tasks`)
    expect(all).toHaveLength(4)
  })

  it('scheitert ein Punkt, entsteht auch die Aufgabe nicht', async () => {
    const [result] = await commitOk(luca, [
      { entryId: randomUUID(), draft: taskDraft({ steps: ['gut', 'x'.repeat(201)] }) },
    ])
    expect(result.status).toBe('FAILED')
    expect(await harness.dataSource.query(`SELECT id FROM tasks`)).toHaveLength(0)
  })

  it('eine Karte von vor dem Feld wird wie bisher übernommen', async () => {
    const { steps: _steps, ...old } = taskDraft()
    void _steps
    const [result] = await commitOk(luca, [{ entryId: randomUUID(), draft: old }])
    expect(result.status).toBe('CREATED')
    expect(await subtasks(result.id)).toEqual([])
  })
})

describe('Auffangnetz: Die KI nennt eine bestehende Aufgabe als neue', () => {
  const { text } = messreiheCase('d54-punkte-ergaenzen')
  const parseD54 = async () => {
    anthropic.reply(messreiheReply('d54-punkte-ergaenzen'))
    return (await parseOk(luca, parseBody(text))).cards
  }
  const count = async () => (await harness.dataSource.query(`SELECT id FROM tasks`)).length

  it('echte Antwort zu d54: ergänzt, übernommen (idempotent) und zurückgenommen', async () => {
    const id = await createTask(luca, { title: 'Ferien vorbereiten' })
    const similar = await createTask(luca, { title: 'Ferien vorbereiten mit Lea' })
    await createTask(luca, { title: 'Pass prüfen', parentTaskId: id })
    const cards = await parseD54()
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({
      draft: {
        kind: 'CHANGE',
        op: 'UPDATE',
        targetState: 'FOUND',
        targetId: id,
        flags: [],
        hints: [{ code: 'TASK_EXISTS', detail: null }],
        changes: { steps: ['Reiseapotheke', 'Ladekabel'], shops: null },
      },
      // Die Antwort der KI bleibt, wie sie war.
      modelEntry: { kind: 'TASK', title: 'Ferien vorbereiten', changeOp: 'NONE', targetTitle: '' },
    })

    const entry = { entryId: cards[0].entryId, draft: cards[0].draft }
    const [first] = await commitOk(luca, [entry])
    expect(first).toMatchObject({ status: 'CHANGED', id, noop: false, undoable: true })
    await commitOk(luca, [entry])
    expect(await titles(id)).toEqual(['Pass prüfen', 'Reiseapotheke', 'Ladekabel'])
    expect(await titles(similar)).toEqual([])
    expect(await undo(entry.entryId)).toMatchObject({ status: 'UNDONE' })
    expect(await titles(id)).toEqual(['Pass prüfen'])
  })

  it('dieselbe parseId nochmals (Neuladen): dieselbe Karte, kein zweiter Aufruf', async () => {
    await createTask(luca, { title: 'Ferien vorbereiten' })
    anthropic.reply(messreiheReply('d54-punkte-ergaenzen'))
    const body = parseBody(text)
    const first = await parseOk(luca, body)
    expect((await parseOk(luca, body)).cards).toEqual(first.cards)
    expect(anthropic.calls).toHaveLength(1)
  })

  it('echte Antwort zu d49: der Ort kommt zur bestehenden Aufgabe dazu', async () => {
    const id = await createTask(luca, { title: 'Auto waschen' })
    const uster = await createShop(luca, 'Waschanlage Uster')
    await ok(luca.client.patch(`/tasks/${id}`, { placeIds: [uster] }))
    await createShop(luca, 'Waschanlage Wetzikon')
    const parseD49 = async () => {
      anthropic.reply(messreiheReply('d49-ort-hinzufuegen'))
      const said = messreiheCase('d49-ort-hinzufuegen').text
      return (await parseOk(luca, parseBody(said))).cards[0]
    }
    const places = async () =>
      (await ok(luca.client.get(`/tasks/${id}`))).places.map((place: any) => place.name)

    const { entryId, draft } = await parseD49()
    expect(draft).toMatchObject({ kind: 'CHANGE', targetId: id, flags: [] })
    const [result] = await commitOk(luca, [{ entryId, draft }])
    expect(result).toMatchObject({ status: 'CHANGED', id })
    expect(await places()).toEqual(['Waschanlage Uster', 'Waschanlage Wetzikon'])

    // Jetzt hat sie den Ort schon: nichts zu ergänzen, also wie bisher ein mögliches Duplikat.
    expect((await parseD49()).draft).toMatchObject({
      kind: 'TASK',
      duplicate: { source: 'EXISTING', entityId: id },
    })
    expect(await undo(entryId)).toMatchObject({ status: 'UNDONE' })
    expect(await places()).toEqual(['Waschanlage Uster'])
  })

  it('eine Frist dabei: bleibt eine neue Aufgabe mit Duplikat-Hinweis', async () => {
    const id = await createTask(luca, { title: 'Ferien vorbereiten' })
    const [entry] = messreiheCase('d54-punkte-ergaenzen').entries
    const dueDate = {
      field: 'dueDate' as const,
      value: '2026-12-10',
      basis: 'ABSOLUTE' as const,
      weekday: 0,
      offset: 0,
    }
    anthropic.reply(entriesReply([{ ...entry!, dates: [dueDate] }]))
    const { cards } = await parseOk(luca, parseBody('Bei Ferien vorbereiten noch zwei, bis 10.12.'))
    expect(cards[0].draft).toMatchObject({
      kind: 'TASK',
      dueDate: '2026-12-10',
      steps: ['Reiseapotheke', 'Ladekabel'],
      duplicate: { source: 'EXISTING', entityKind: 'TASK', entityId: id, match: 'TITLE' },
    })
  })

  it('zwei gleichnamige: Auswahl; ohne Wahl wird nichts übernommen', async () => {
    const one = await createTask(luca, { title: 'Ferien vorbereiten' })
    const two = await createTask(luca, { title: 'ferien vorbereiten!' })
    const [{ entryId, draft }] = await parseD54()
    expect(draft).toMatchObject({ kind: 'CHANGE', targetState: 'AMBIGUOUS', targetId: null })
    expect(draft.candidates.map((c: DictationTargetCandidate) => c.entityId).sort()).toEqual(
      [one, two].sort(),
    )
    const [open] = await commitOk(luca, [{ entryId, draft }])
    expect(open.status).toBe('FAILED')
    expect(await count()).toBe(2)
    const [chosen] = await commitOk(luca, [{ entryId, draft: { ...draft, targetId: two } }])
    expect(chosen).toMatchObject({ status: 'CHANGED', id: two })
    expect(await titles(two)).toEqual(['Reiseapotheke', 'Ladekabel'])
    expect(await titles(one)).toEqual([])
  })

  it('erledigte Aufgabe gleichen Namens: neue Aufgabe ohne Hinweis', async () => {
    const id = await createTask(luca, { title: 'Ferien vorbereiten' })
    await ok(luca.client.post(`/tasks/${id}/complete`, {}))
    const [{ entryId, draft }] = await parseD54()
    expect(draft).toMatchObject({ kind: 'TASK', duplicate: null })
    const [result] = await commitOk(luca, [{ entryId, draft }])
    expect(result.status).toBe('CREATED')
    expect(result.id).not.toBe(id)
  })

  it('Titel nur ähnlich oder Aufgabe eines fremden Mandanten: neue Aufgabe', async () => {
    await createTask(luca, { title: 'Ferien vorbereiten mit Lea' })
    expect((await parseD54())[0].draft).toMatchObject({ kind: 'TASK', duplicate: null })
    const partner = await inviteUser(harness, luca)
    await createTask(luca, { title: 'Ferien vorbereiten' })
    anthropic.reply(messreiheReply('d54-punkte-ergaenzen'))
    const { cards } = await parseOk(partner, parseBody(text))
    expect(cards[0].draft).toMatchObject({ kind: 'TASK', duplicate: null })
  })

  it('«Stattdessen neu»: Die Neuprüfung meldet nur das Duplikat, übernommen entsteht eine zweite', async () => {
    const id = await createTask(luca, { title: 'Ferien vorbereiten' })
    const [{ entryId }] = await parseD54()
    const draft = taskDraft({ title: 'Ferien vorbereiten', steps: ['Reiseapotheke'] })
    const [checked] = await duplicatesOk(luca, [{ entryId, kind: 'TASK', title: draft.title }])
    expect(checked.duplicate).toMatchObject({ source: 'EXISTING', entityId: id })
    const [result] = await commitOk(luca, [{ entryId, draft }])
    expect(result.status).toBe('CREATED')
    expect(await count()).toBe(3)
    expect(await titles(id)).toEqual([])
  })

  it('«Antwort sagen» bleibt beim festen Eintrag und zeigt keinen Hinweis', async () => {
    const id = await createTask(luca, { title: 'Ferien vorbereiten' })
    await createTask(luca, { title: 'Ferien vorbereiten' })
    anthropic.reply(messreiheReply('d54-punkte-ergaenzen'))
    const body = { ...parseBody(text), target: { entityType: 'TASK', id } }
    const { cards } = await parseOk(luca, body)
    expect(cards[0].draft).toMatchObject({ kind: 'CHANGE', targetId: id, hints: [] })
  })
})

describe('Bestehende Aufgabe ergänzen', () => {
  it('aufteilen, übernehmen, zurücknehmen; der Titel der Unteraufgaben geht nicht an Claude', async () => {
    const id = await createTask(luca, { title: 'Ferien vorbereiten' })
    await createTask(luca, { title: 'Geheimpunkt', parentTaskId: id })
    anthropic.reply(
      entriesReply([
        changeEntry({
          changeOp: 'UPDATE',
          targetKind: 'TASK',
          targetTitle: 'Ferien vorbereiten',
          steps: ['Reiseapotheke', 'geheimpunkt', 'Ladekabel'],
        }),
      ]),
    )
    const { cards } = await parseOk(luca, parseBody('Bei Ferien noch Reiseapotheke, Ladekabel'))
    expect(cards[0].draft).toMatchObject({
      targetId: id,
      hints: [{ code: 'STEPS_KNOWN', detail: 'geheimpunkt' }],
      candidates: [{ before: { openSteps: ['Geheimpunkt'], parent: null } }],
    })
    expect(JSON.stringify(anthropic.calls[0]!.body)).not.toContain('Geheimpunkt')

    const entry = { entryId: cards[0].entryId, draft: cards[0].draft }
    const [result] = await commitOk(luca, [entry])
    expect(result).toMatchObject({ status: 'CHANGED', id, noop: false, undoable: true })
    await commitOk(luca, [entry])
    // Neues kommt unten an, Vorhandenes nicht doppelt.
    expect(await titles(id)).toEqual(['Geheimpunkt', 'Reiseapotheke', 'Ladekabel'])

    expect(await undo(entry.entryId)).toMatchObject({ status: 'UNDONE' })
    expect(await titles(id)).toEqual(['Geheimpunkt'])
    expect(await undo(entry.entryId)).toMatchObject({ status: 'UNDONE' })
  })

  it('zusammen mit einer Frist; Rückgängig nimmt beides zurück', async () => {
    const id = await createTask(luca, { title: 'Umzug' })
    const { entryId } = await append(id, 'Umzug', ['Kartons'], { dueDate: '2026-12-10' })
    expect((await ok(luca.client.get(`/tasks/${id}`))).latestEndAt).not.toBeNull()
    expect(await titles(id)).toEqual(['Kartons'])
    expect(await undo(entryId)).toMatchObject({ status: 'UNDONE' })
    expect((await ok(luca.client.get(`/tasks/${id}`))).latestEndAt).toBeNull()
    expect(await titles(id)).toEqual([])
  })

  it.each([
    [
      'bearbeitet',
      (id: string) =>
        // Wie später am Tag umbenannt (der Test selbst läuft in unter einer Sekunde).
        harness.dataSource.query(
          `UPDATE tasks SET updated_at = created_at + interval '1 minute' WHERE id = $1`,
          [id],
        ),
    ],
    [
      'kommentiert',
      (id: string) => ok(luca.client.post(`/tasks/${id}/comments`, { bodyMd: 'Notiz' })),
    ],
    [
      'mit einem Ort versehen',
      async (id: string) => {
        const shop = await createShop(luca, 'Brockenhaus')
        await ok(luca.client.patch(`/tasks/${id}`, { placeIds: [shop] }))
      },
    ],
  ])('Rückgängig, ein Punkt seither %s: «inzwischen geändert», alles bleibt', async (_, touch) => {
    const id = await createTask(luca, { title: 'Umzug' })
    const { entryId } = await append(id, 'Umzug', ['Kartons', 'Schlüssel'])
    await touch((await subtasks(id))[0].id)
    expect(await undo(entryId)).toMatchObject({ status: 'CONFLICT', title: 'Umzug' })
    expect(await titles(id)).toEqual(['Kartons', 'Schlüssel'])
  })

  it('Rückgängig: weitere Punkte daneben und Umsortieren stören nicht; Gelöschtes ist erledigt', async () => {
    const id = await createTask(luca, { title: 'Umzug' })
    const { entryId } = await append(id, 'Umzug', ['Kartons', 'Schlüssel'])
    const own = await createTask(luca, { title: 'Von Hand', parentTaskId: id })
    const [boxes] = await subtasks(id)
    const last = (await subtasks(id)).find((t) => t.title === 'Schlüssel')
    await ok(luca.client.patch(`/tasks/${last.id}`, { sortAfterTaskId: own }))
    await luca.client.delete(`/tasks/${boxes.id}`)
    expect(await undo(entryId)).toMatchObject({ status: 'UNDONE' })
    expect(await titles(id)).toEqual(['Von Hand'])

    const second = await append(id, 'Umzug', ['Nur einer'])
    const added = (await subtasks(id)).find((t) => t.title === 'Nur einer')
    await luca.client.delete(`/tasks/${added.id}`)
    expect(await undo(second.entryId)).toMatchObject({ status: 'ALREADY' })
  })

  it('Ziel ist selbst eine Unteraufgabe: Neues kommt zur Aufgabe darüber', async () => {
    const parent = await createTask(luca, { title: 'Sommer planen' })
    const child = await createTask(luca, { title: 'Koffer packen', parentTaskId: parent })
    const result = await append(child, 'Koffer packen', ['Badehose', 'koffer packen'])
    expect(result).toMatchObject({ status: 'CHANGED', id: child })
    expect(await titles(parent)).toEqual(['Koffer packen', 'Badehose'])
    expect(await undo(result.entryId)).toMatchObject({ status: 'UNDONE' })
    expect(await titles(parent)).toEqual(['Koffer packen'])
  })

  it('Ziel war eine Unteraufgabe und ist inzwischen gelöscht: Rückgängig nimmt das Neue mit', async () => {
    const parent = await createTask(luca, { title: 'Sommer planen' })
    const child = await createTask(luca, { title: 'Koffer packen', parentTaskId: parent })
    const first = await append(child, 'Koffer packen', ['Badehose'])
    const second = await append(child, 'Koffer packen', ['Hut'])
    const hat = (await subtasks(parent)).find((task) => task.title === 'Hut')
    await ok(luca.client.post(`/tasks/${hat.id}/comments`, { bodyMd: 'Notiz' }))
    await luca.client.delete(`/tasks/${child}`)
    expect(await undo(first.entryId)).toMatchObject({ status: 'UNDONE' })
    expect(await undo(second.entryId)).toMatchObject({ status: 'CONFLICT' })
    expect(await titles(parent)).toEqual(['Hut'])
  })

  it('Aufgabe darüber schon erledigt: klare Meldung statt eines 500', async () => {
    const parent = await createTask(luca, { title: 'Sommer planen' })
    const child = await createTask(luca, { title: 'Koffer packen', parentTaskId: parent })
    await harness.dataSource.query(
      `UPDATE tasks SET status_id = (SELECT id FROM statuses WHERE category = 'DONE'
         AND workspace_id = $2 LIMIT 1), completed_at = now() WHERE id = $1`,
      [parent, luca.workspaceId],
    )
    const result = await append(child, 'Koffer packen', ['Badehose'])
    expect(result).toMatchObject({ status: 'FAILED', error: { code: 'PARENT_CLOSED' } })
    expect(await titles(parent)).toEqual(['Koffer packen'])
  })

  it('zwischen Karte und Übernehmen: Punkt schon da → nichts doppelt; Aufgabe erledigt → abgelehnt', async () => {
    const id = await createTask(luca, { title: 'Umzug' })
    const chosen = await candidate('Umzug', id)
    await createTask(luca, { title: 'Kartons', parentTaskId: id })
    const [same] = await commitOk(luca, [
      { entryId: randomUUID(), draft: card(chosen, { steps: ['kartons'] }) },
    ])
    expect(same).toMatchObject({ status: 'CHANGED', noop: true, undoable: false })
    expect(await titles(id)).toEqual(['Kartons'])

    await ok(luca.client.post(`/tasks/${id}/complete`, { completeSubtasks: true }))
    const [closed] = await commitOk(luca, [
      { entryId: randomUUID(), draft: card(chosen, { steps: ['Neu'] }) },
    ])
    expect(closed).toMatchObject({ status: 'FAILED', error: { code: 'CHANGED_MEANWHILE' } })
  })

  it('gleichzeitig von zwei Geräten derselbe Punkt: einmal', async () => {
    const id = await createTask(luca, { title: 'Umzug' })
    const draft = card(await candidate('Umzug', id), { steps: ['Kartons'] })
    const results = await Promise.all(
      [0, 1, 2].map(() => commitOk(luca, [{ entryId: randomUUID(), draft }])),
    )
    expect(results.flat().every((r) => r.status === 'CHANGED')).toBe(true)
    expect(await titles(id)).toEqual(['Kartons'])
  })

  it('fremder Mandant: kein Ziel, nichts angelegt', async () => {
    const id = await createTask(luca, { title: 'Umzug' })
    const draft = card(await candidate('Umzug', id), { steps: ['Kartons'] })
    const partner = await inviteUser(harness, luca)
    const [result] = await commitOk(partner, [{ entryId: randomUUID(), draft }])
    expect(result).toMatchObject({ status: 'FAILED', error: { code: 'TARGET_GONE' } })
    expect(await titles(id)).toEqual([])
  })
})

describe('«Antwort sagen» mit Unteraufgaben', () => {
  it('hängt sie an den festen Eintrag', async () => {
    const id = await createTask(luca, { title: 'Umzug' })
    anthropic.reply(
      entriesReply([
        changeEntry({
          changeOp: 'UPDATE',
          targetKind: 'TASK',
          targetTitle: 'Umzug',
          durationMinutes: 60,
          steps: ['Kartons'],
        }),
      ]),
    )
    const response = await parse(luca, {
      ...parseBody('eine Stunde, und noch Kartons'),
      target: { entityType: 'TASK', id },
    } as never)
    const [answer] = response.body.cards
    expect(answer.draft).toMatchObject({ targetId: id, changes: { steps: ['Kartons'] } })
    const [result] = await commitOk(luca, [{ entryId: answer.entryId, draft: answer.draft }])
    expect(result.status).toBe('CHANGED')
    expect(await titles(id)).toEqual(['Kartons'])
  })
})
