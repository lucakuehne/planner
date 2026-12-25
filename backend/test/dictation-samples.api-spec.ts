import { randomUUID } from 'node:crypto'
import { Logger } from '@nestjs/common'
import {
  compactModelEntry,
  dictationSampleExportSchema,
  toSampleDraft,
  type DictationDraft,
} from '@planner/shared'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DictationSamples1788700000000 } from '../src/database/migrations/1788700000000-DictationSamples'
import { DictationSamplesService } from '../src/dictation/samples/dictation-samples.service'
import {
  DICTATION_NOW,
  commitOk,
  enableFakeDictation,
  fixDictationClock,
  messreiheCase,
  messreiheContext,
  messreiheReply,
  parseBody,
  parseOk,
} from './dictation-helpers'
import { type FakeAnthropic } from './fake-anthropic'
import { createFirstUser, createShop, inviteUser, type TestUser } from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Aufbewahrte Diktate (`docs/entwurf-mehrteilige-aufgaben.md`, 9 und 14):
 * Schalter, Idempotenz, nur die eigenen, Ablauf, Löschen, Export, Migration.
 * Kein Netz: Antworten der KI kommen aus dem falschen `fetch`.
 */
let harness: ApiHarness
let anthropic: FakeAnthropic
let luca: TestUser

const PATH = '/capture/dictation/samples'
const LONG = 'd28-langes-diktat'
const SHORT = 'd17-unbekannter-laden'

beforeAll(async () => {
  anthropic = enableFakeDictation()
  fixDictationClock()
  harness = await startApiHarness()
}, 180_000)

afterAll(async () => {
  await harness?.stop()
})

beforeEach(async () => {
  await harness.reset()
  anthropic.reset()
  luca = await createFirstUser(harness)
  for (const name of messreiheContext().shops) await createShop(luca, name)
})

afterEach(() => {
  expect(anthropic.unexpectedCalls).toBe(0)
})

async function ok(response: Promise<{ status: number; body: any }>, status = 200): Promise<any> {
  const result = await response
  expect(result.status, JSON.stringify(result.body)).toBe(status)
  return result.body
}

interface Parsed {
  parseId: string
  cards: Array<{ entryId: string; draft: DictationDraft; modelEntry: any }>
}

/** Aufteilen mit einer Antwort der Messreihe. */
async function split(user: TestUser, id = SHORT): Promise<Parsed> {
  anthropic.reply(messreiheReply(id))
  return parseOk(user, parseBody(messreiheCase(id).text))
}

/** Die Meldung des Geräts; ohne `adopt` ist alles unverändert übernommen. */
function sampleBody(
  parsed: Parsed,
  text: string,
  over: Record<string, unknown> = {},
  adopt: (draft: DictationDraft, index: number) => DictationDraft | null = (draft) => draft,
) {
  return {
    dictationId: randomUUID(),
    parseId: parsed.parseId,
    text,
    dictatedAt: DICTATION_NOW.toISOString(),
    cards: parsed.cards.map((card, index) => {
      const adopted = adopt(card.draft, index)
      return {
        entryId: card.entryId,
        modelEntry: compactModelEntry(card.modelEntry),
        proposed: toSampleDraft(card.draft),
        adopted: adopted && toSampleDraft(adopted),
      }
    }),
    ...over,
  }
}

async function keepOne(user: TestUser, over: Record<string, unknown> = {}): Promise<any> {
  const parsed = await split(user)
  const body = sampleBody(parsed, messreiheCase(SHORT).text, over)
  expect(await ok(user.client.post(PATH, body))).toEqual({ stored: true })
  return (await ok(user.client.get(PATH))).items[0]
}

async function rows(): Promise<any[]> {
  return harness.dataSource.query(`SELECT * FROM dictation_samples ORDER BY created_at, id`)
}

const age = (id: string, days: number) =>
  harness.dataSource.query(
    `UPDATE dictation_samples SET created_at = now() - make_interval(days => $2) WHERE id = $1`,
    [id, days],
  )
const purge = () => harness.app.get(DictationSamplesService).purgeExpired()

describe('Speichern', () => {
  it('ist standardmässig ein, auch ohne Zeile in den Einstellungen', async () => {
    expect(await ok(luca.client.get('/settings'))).toMatchObject({
      dictationSamplesEnabled: true,
      dictationSampleDays: 90,
    })
    await harness.dataSource.query(`DELETE FROM user_settings`)
    await keepOne(luca)
    expect(await rows()).toHaveLength(1)
  })

  it('Text, Antwort der KI und Korrekturen; Orte mit Namen', async () => {
    const parsed = await split(luca, LONG)
    const { text } = messreiheCase(LONG)
    // Beim Aufteilen und Übernehmen entsteht noch keine Probe.
    await commitOk(luca, [{ entryId: parsed.cards[0]!.entryId, draft: parsed.cards[0]!.draft }])
    expect(await rows()).toHaveLength(0)

    const body = sampleBody(parsed, text, {}, (draft, index) =>
      index === 0
        ? ({ ...draft, title: 'Von Hand' } as DictationDraft)
        : index === 1
          ? null
          : draft,
    )
    expect(await ok(luca.client.post(PATH, body))).toEqual({ stored: true })

    const [row] = await rows()
    expect(row).toMatchObject({
      text,
      source: 'setting',
      time_zone: 'Europe/Zurich',
      model: 'claude-sonnet-5-5',
      reference_at: DICTATION_NOW,
      keep: false,
    })
    expect(row.prompt_hash).toMatch(/^[0-9a-f]{16}$/)
    expect(row.schema_hash).toMatch(/^[0-9a-f]{16}$/)
    expect(row.model_output).toEqual(parsed.cards.map((card) => card.modelEntry))

    const list = await ok(luca.client.get(PATH))
    expect(list).toMatchObject({ total: 1, evalCases: 0 })
    expect(list.items[0]).toMatchObject({ kept: 8, edited: 1, discarded: 1 })
    expect([...list.items[0].excerpt].length).toBeLessThanOrEqual(60)
    const detail = await ok(luca.client.get(`${PATH}/${list.items[0].id}`))
    expect(detail.text).toBe(text)
    expect(detail.cards[0].changes).toEqual([
      { field: 'title', before: (parsed.cards[0]!.draft as any).title, after: 'Von Hand' },
    ])
    expect(detail.cards[1]).toMatchObject({ result: 'DISCARDED', adopted: null })
    // Keine Kennung eines Orts, nur Namen.
    expect(JSON.stringify(detail.cards)).not.toContain('shopId')
    expect(JSON.stringify(detail.cards)).not.toContain('gelöschter Ort')
  })

  it('Antworten auf Rückfragen zählen als unverändert; ohne Angabe wie bisher', async () => {
    const { text } = messreiheCase(SHORT)
    for (const answered of [['quantity'], undefined]) {
      const parsed = await split(luca)
      const body = sampleBody(
        parsed,
        text,
        {},
        (draft) => ({ ...draft, quantity: '3 Säcke' }) as DictationDraft,
      )
      const cards = body.cards.map((card) => ({ ...card, answered }))
      expect(await ok(luca.client.post(PATH, { ...body, cards }))).toEqual({ stored: true })
    }
    const { items } = await ok(luca.client.get(PATH))
    expect(items).toMatchObject([
      { kept: 0, edited: 1 },
      { kept: 1, edited: 0 },
    ])
    const [old, marked] = await Promise.all(
      items.map((item: { id: string }) => ok(luca.client.get(`${PATH}/${item.id}`))),
    )
    expect(marked.cards[0]).toMatchObject({ result: 'KEPT' })
    expect(marked.cards[0].changes).toMatchObject([{ field: 'quantity', answered: true }])
    expect(old.cards[0].changes[0]).not.toHaveProperty('answered')
  })

  it('Schalter aus: der Server speichert nichts, ausser es ist ausdrücklich gemeldet', async () => {
    await ok(luca.client.patch('/settings', { dictationSamplesEnabled: false }))
    const parsed = await split(luca)
    const body = sampleBody(parsed, 'Vogelfutter')
    expect(await ok(luca.client.post(PATH, body))).toEqual({ stored: false })
    expect(await rows()).toHaveLength(0)

    const flagged = { ...body, flagged: true, note: 'Laden falsch' }
    expect(await ok(luca.client.post(PATH, flagged))).toEqual({ stored: true })
    expect((await rows())[0]).toMatchObject({ source: 'manual', note: 'Laden falsch' })
  })

  it('Wiederholung, auch gleichzeitig: eine Probe; nach dem Löschen kommt sie nicht zurück', async () => {
    const parsed = await split(luca)
    const body = sampleBody(parsed, 'Vogelfutter')
    const answers = await Promise.all([1, 2, 3].map(() => ok(luca.client.post(PATH, body))))
    expect(answers).toEqual([{ stored: true }, { stored: true }, { stored: true }])
    const [row] = await rows()
    expect(await rows()).toHaveLength(1)

    await ok(luca.client.delete(`${PATH}/${row.id}`), 204)
    expect(await ok(luca.client.post(PATH, body))).toEqual({ stored: true })
    expect(await rows()).toHaveLength(0)
  })

  it('unbekannter und fremder Lauf: nichts gespeichert', async () => {
    const parsed = await split(luca)
    const body = sampleBody(parsed, 'Vogelfutter')
    const unknown = { ...body, parseId: randomUUID() }
    expect(await ok(luca.client.post(PATH, unknown))).toEqual({ stored: false })
    const partner = await inviteUser(harness, luca)
    expect(await ok(partner.client.post(PATH, body))).toEqual({ stored: false })
    expect(await rows()).toHaveLength(0)
    // Der fremde Versuch belegt den Lauf nicht.
    expect(await ok(luca.client.post(PATH, body))).toEqual({ stored: true })
  })

  it('kaputte Meldung → 400; Fehler der Datenbank → 503, ohne Inhalt im Protokoll', async () => {
    const parsed = await split(luca)
    const body = sampleBody(parsed, 'Geheimwort Pfannkuchen')
    const bad = { ...body, cards: [{ ...body.cards[0], modelEntry: { kind: 'QUATSCH' } }] }
    await ok(luca.client.post(PATH, bad), 400)
    await ok(luca.client.post(PATH, { ...body, text: 'Geheimwort \u0000' }), 400)

    const lines: string[] = []
    const spies = (['log', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        lines.push(JSON.stringify(args))
      }),
    )
    // TypeORM schreibt gescheiterte Abfragen selbst auf die Konsole.
    const consoles = (['log', 'info', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(' '))
      }),
    )
    await harness.dataSource.query(`ALTER TABLE dictation_samples RENAME TO weg`)
    try {
      await ok(luca.client.post(PATH, body), 503)
    } finally {
      await harness.dataSource.query(`ALTER TABLE weg RENAME TO dictation_samples`)
      spies.forEach((spy) => spy.mockRestore())
      consoles.forEach((spy) => spy.mockRestore())
    }
    expect(lines.join('\n')).toContain('nicht aufbewahrt')
    expect(lines.join('\n')).toContain('dictation_samples')
    expect(lines.join('\n')).not.toContain('Geheimwort')
    // Der Lauf ist nicht verbraucht: der nächste Versuch gelingt.
    expect(await ok(luca.client.post(PATH, body))).toEqual({ stored: true })
  })
})

describe('Nur die eigenen', () => {
  it('Verwalter und Mitglieder desselben Mandanten sehen, ändern und löschen Fremdes nicht', async () => {
    const mine = await keepOne(luca)
    const partner = await inviteUser(harness, luca)
    const check = async () => {
      expect(await ok(partner.client.get(PATH))).toEqual({ total: 0, evalCases: 0, items: [] })
      await ok(partner.client.get(`${PATH}/${mine.id}`), 404)
      await ok(partner.client.patch(`${PATH}/${mine.id}`, { keep: true }), 404)
      await ok(partner.client.delete(`${PATH}/${mine.id}`), 404)
      expect(await ok(partner.client.delete(PATH))).toEqual({ deleted: 0 })
      expect((await ok(partner.client.get(`${PATH}/export`))).cases).toEqual([])
    }
    await check()

    // Dieselbe Prüfung im selben Mandanten: die Probe gehört dort jemand anderem.
    await ok(luca.client.patch(`${PATH}/${mine.id}`, { evalCase: true }))
    await harness.dataSource.query(`UPDATE dictation_samples SET workspace_id = $1`, [
      partner.workspaceId,
    ])
    await check()
    expect(await rows()).toHaveLength(1)
  })
})

describe('Ablauf und Löschen', () => {
  it('nach 90 Tagen weg, «Behalten» bleibt; eine kürzere Frist gilt auch für Ältere', async () => {
    const sample = await keepOne(luca)
    await age(sample.id, 89)
    expect(await purge()).toBe(0)
    await ok(luca.client.patch('/settings', { dictationSampleDays: 365 }))
    await age(sample.id, 91)
    expect(await purge()).toBe(0)
    await ok(luca.client.patch('/settings', { dictationSampleDays: 30 }))
    expect((await ok(luca.client.patch(`${PATH}/${sample.id}`, { keep: true }))).keep).toBe(true)
    expect(await purge()).toBe(0)
    await ok(luca.client.patch(`${PATH}/${sample.id}`, { keep: false }))
    expect(await purge()).toBe(1)
    expect((await luca.client.patch('/settings', { dictationSampleDays: 45 })).status).toBe(400)
  })

  it('ohne Zeile in den Einstellungen gelten 90 Tage', async () => {
    const sample = await keepOne(luca)
    await harness.dataSource.query(`DELETE FROM user_settings`)
    await age(sample.id, 89)
    expect(await purge()).toBe(0)
    await age(sample.id, 91)
    expect(await purge()).toBe(1)
  })

  it('«Alle löschen» nimmt auch Behaltenes mit', async () => {
    const sample = await keepOne(luca)
    await ok(luca.client.patch(`${PATH}/${sample.id}`, { keep: true }))
    expect(await ok(luca.client.delete(PATH))).toEqual({ deleted: 1 })
  })

  it('Löschen des Mandanten bzw. der Person nimmt die Proben mit', async () => {
    const partner = await inviteUser(harness, luca)
    await keepOne(luca)
    // Eine Person lässt sich erst löschen, wenn ihr kein Mandant mehr gehört.
    await harness.dataSource.query(
      `UPDATE workspaces SET owner_user_id = $1 WHERE owner_user_id = $2`,
      [partner.userId, luca.userId],
    )
    await harness.dataSource.query(`DELETE FROM users WHERE id = $1`, [luca.userId])
    expect(await rows()).toHaveLength(0)

    await keepOne(partner)
    await harness.dataSource.query(`DELETE FROM workspaces WHERE id = $1`, [partner.workspaceId])
    expect(await rows()).toHaveLength(0)
  })
})

describe('Messfälle', () => {
  it('markieren nimmt vom Ablauf aus, unabhängig von «Behalten»', async () => {
    const sample = await keepOne(luca)
    await age(sample.id, 91)
    const patch = (body: object) => ok(luca.client.patch(`${PATH}/${sample.id}`, body))
    expect(await patch({ evalCase: true })).toMatchObject({ evalCase: true, keep: false })
    await patch({ keep: true })
    await patch({ keep: false })
    expect(await purge()).toBe(0)
    // Zurückgenommen: Die Frist gilt wieder.
    expect(await patch({ evalCase: false })).toMatchObject({ evalCase: false, keep: false })
    expect(await purge()).toBe(1)
  })

  it('der Export trägt Text, Kontext und Erwartung', async () => {
    const sample = await keepOne(luca)
    const marked = await ok(luca.client.patch(`${PATH}/${sample.id}`, { evalCase: true }))
    expect(marked).toMatchObject({ evalCase: true })
    expect((await ok(luca.client.get(PATH))).evalCases).toBe(1)

    const data = await ok(luca.client.get(`${PATH}/export`))
    expect(dictationSampleExportSchema.parse(data)).toEqual(data)
    expect(data.cases).toHaveLength(1)
    expect(data.cases[0]).toMatchObject({
      id: `local-${sample.id.slice(0, 8)}`,
      text: messreiheCase(SHORT).text,
      focus: [],
      context: { today: '2026-12-02', dictatedAt: DICTATION_NOW.toISOString() },
      expected: { countExact: true, entries: [{ kind: 'PURCHASE' }] },
    })
    expect(data.cases[0].context.shops).toContain('Coop')
  })

  it('eine Antwort zu einem festen Eintrag taugt nicht als Messfall', async () => {
    const sample = await keepOne(luca, { answer: true })
    expect(sample.answer).toBe(true)
    await ok(luca.client.patch(`${PATH}/${sample.id}`, { evalCase: true }), 400)
  })
})

describe('Migration', () => {
  it('zurück und wieder vorwärts; bestehende Personen bekommen «ein» und 90 Tage', async () => {
    await keepOne(luca)
    const migration = new DictationSamples1788700000000()
    const runner = harness.dataSource.createQueryRunner()
    await runner.connect()
    try {
      await runner.startTransaction()
      await migration.down(runner)
      const [gone] = await runner.query(
        `SELECT to_regclass('dictation_samples') AS t,
                (SELECT count(*)::int FROM information_schema.columns
                  WHERE table_schema = 'public'
                    AND column_name IN ('dictation_samples_enabled', 'dictation_sample_days',
                                        'prompt_hash', 'schema_hash', 'sampled_at')) AS n`,
      )
      expect(gone).toEqual({ t: null, n: 0 })
      // Läufe und Einstellungen überleben den Rückweg.
      expect(await runner.query(`SELECT 1 FROM dictation_runs`)).toHaveLength(1)
      await migration.up(runner)
      await runner.commitTransaction()
    } finally {
      await runner.release()
    }
    expect(await ok(luca.client.get('/settings'))).toMatchObject({
      dictationSamplesEnabled: true,
      dictationSampleDays: 90,
    })
    await keepOne(luca)
  })

  it('Entitäten und Schema stimmen überein', async () => {
    const pending = await harness.dataSource.driver.createSchemaBuilder().log()
    const own = pending.upQueries
      .map((q) => q.query)
      .filter((q) => /dictation|user_settings/.test(q))
    expect(own).toEqual([])
  })
})
