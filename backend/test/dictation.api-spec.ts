import { randomUUID } from 'node:crypto'
import {
  DICTATION_FRAGMENT_MAX_CHARS,
  DICTATION_MAX_TEXT_CHARS,
  dictationResultPayloadSchema,
} from '@planner/shared'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DictationResultsService } from '../src/dictation/dictation-results.service'
import { QUEUES } from '../src/jobs/jobs.service'
import {
  DICTATION_NOW,
  TODAY,
  dictationTablesAsText,
  enableFakeDictation,
  fixDictationClock,
  messreiheCase,
  messreiheContext,
  messreiheReply,
  parse,
  parseBody,
  parseOk,
  runRows,
} from './dictation-helpers'
import {
  entriesReply,
  errorReply,
  connectionErrorReply,
  maxTokensReply,
  messageReply,
  refusalReply,
  type FakeAnthropic,
  type FakeAnthropicReply,
} from './fake-anthropic'
import {
  createFirstUser,
  createItem,
  createShop,
  createTag,
  createTask,
  inviteUser,
  type TestUser,
} from './fixtures'
import { startApiHarness, type ApiHarness } from './harness'

/**
 * Diktat aufteilen (`docs/spec-diktat.md`, 4.6, 7.4): `parse`, Status,
 * Tageslimit, Ergebnis 24 Stunden, Aufräumen.
 *
 * **Nie die echte API:** ein erfundener Schlüssel und ein falscher `fetch`
 * (`enableFakeDictation`), gesetzt bevor die Anwendung ihre Konfiguration
 * liest. Die Antworten der KI sind echte Antworten der Messreihe vom
 * 02.12.2026 auf erfundene Diktate. Die DB-Isolation beweist `harness.ts`.
 */
let harness: ApiHarness
let anthropic: FakeAnthropic
let luca: TestUser
let shops: Record<string, string>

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
  const context = messreiheContext()
  shops = {}
  for (const name of context.shops) shops[name] = await createShop(luca, name)
  for (const name of context.tags) await createTag(luca, { name })
})

afterEach(() => {
  // Jeder Aufruf hatte eine vorbereitete Antwort; nie ein Griff ins Leere.
  expect(anthropic.unexpectedCalls).toBe(0)
})

/** Wartet, bis die Bedingung gilt (höchstens 10 s). */
async function waitFor(condition: () => boolean): Promise<void> {
  const until = Date.now() + 10_000
  while (!condition()) {
    if (Date.now() > until) throw new Error('Bedingung trat nicht ein.')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/** Eine Antwort, die erst nach `release()` kommt. */
function gatedReply(reply: FakeAnthropicReply): { reply: FakeAnthropicReply; release: () => void } {
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  return {
    release,
    reply: async (call, init) => {
      await gate
      return reply(call, init)
    },
  }
}

async function status(user: TestUser = luca): Promise<any> {
  const response = await user.client.get('/capture/dictation/status')
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body
}

async function makeViewer(user: TestUser): Promise<void> {
  await harness.dataSource.query(
    `UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1`,
    [user.userId],
  )
}

describe('Status', () => {
  it('meldet eingerichtet, Modell, Zählung und Tageslimit (Vorgabe 50)', async () => {
    expect(await status()).toEqual({
      enabled: true,
      model: 'claude-sonnet-5-5',
      usedToday: 0,
      dailyLimit: 50,
    })
    anthropic.reply(messreiheReply('d17-unbekannter-laden'))
    await parseOk(luca, parseBody('Vogelfutter in der Landi.'))
    expect((await status()).usedToday).toBe(1)
  })

  it('jede Rolle darf ihn lesen, auch VIEWER', async () => {
    await makeViewer(luca)
    expect((await status()).enabled).toBe(true)
  })
})

describe('Aufteilen', () => {
  it('Messreihe d01: Karten aus der echten Antwort, Läden aufgelöst, Kontext ohne bestehende Titel', async () => {
    // Bestehende Einträge, deren Titel nie an die KI gehen dürfen.
    await createTask(luca, { title: 'Altbestand Quittung Zollfreilager' })
    await createItem(luca, { name: 'Altbestand Spezialleim' })

    anthropic.reply(messreiheReply('d01-gemischt-unterwegs'))
    const { text } = messreiheCase('d01-gemischt-unterwegs')
    const body = parseBody(text)
    const result = await parseOk(luca, body)

    expect(dictationResultPayloadSchema.safeParse(result).success).toBe(true)
    expect(result).toMatchObject({
      parseId: body.parseId,
      today: TODAY,
      dictatedAt: DICTATION_NOW.toISOString(),
      truncated: false,
      usedToday: 1,
      dailyLimit: 50,
    })
    const drafts = result.cards.map((card: any) => card.draft)
    expect(drafts.map((draft: any) => draft.kind)).toEqual([
      'EVENT',
      'ITEM',
      'ITEM',
      'ITEM',
      'TASK',
    ])
    expect(drafts[0]).toMatchObject({ title: 'Zahnarzt', date: '2026-12-03', startTime: '14:30' })
    expect(drafts[1]).toMatchObject({
      title: 'Milch',
      shops: [{ kind: 'MATCH', shopId: shops.Coop }],
    })
    expect(drafts[4]).toMatchObject({ title: 'Steuererklärung abschicken', dueDate: '2026-12-04' })
    for (const card of result.cards) {
      expect(card.entryId).toMatch(/^[0-9a-f-]{36}$/)
      expect(card.draft.duplicate).toBeNull()
    }

    // Genau ein Aufruf, an die feste Adresse, mit dem erfundenen Schlüssel.
    expect(anthropic.calls).toHaveLength(1)
    const [call] = anthropic.calls
    expect(call!.url).toBe('https://api.anthropic.com/v1/messages')
    expect(JSON.stringify([...call!.headers])).toContain('sk-ant-test-nicht-echt')
    const sent = anthropic.allBodies()
    expect(sent).toContain('Coop Bahnhof')
    expect(sent).toContain('Familie')
    expect(sent).not.toContain('Altbestand')
  })

  it('dieselbe parseId zweimal: Claude einmal, Zählung einmal, dieselben Karten', async () => {
    anthropic.reply(messreiheReply('d01-gemischt-unterwegs'))
    const body = parseBody(messreiheCase('d01-gemischt-unterwegs').text)
    const first = await parseOk(luca, body)
    const second = await parseOk(luca, body)

    expect(anthropic.calls).toHaveLength(1)
    expect(second.cards).toEqual(first.cards)
    expect(second.usedToday).toBe(1)
    expect(await runRows(harness)).toHaveLength(1)
  })

  it('dieselbe parseId gleichzeitig: ein Aufruf, beide bekommen das Ergebnis', async () => {
    const gated = gatedReply(messreiheReply('d17-unbekannter-laden'))
    anthropic.reply(gated.reply)
    const body = parseBody('Vogelfutter in der Landi.')
    const first = parse(luca, body)
    await waitFor(() => anthropic.calls.length === 1)
    const second = parse(luca, body)
    gated.release()
    const [a, b] = await Promise.all([first, second])
    expect(a.status).toBe(200)
    expect(b.status).toBe(200)
    expect(b.body.cards).toEqual(a.body.cards)
    expect(anthropic.calls).toHaveLength(1)
    expect(await runRows(harness)).toHaveLength(1)
  })

  it('ein zweiter Aufruf mit anderer parseId wartet nicht, sondern meldet 409 BUSY (ganze Installation)', async () => {
    const partner = await inviteUser(harness, luca)
    const gated = gatedReply(messreiheReply('d17-unbekannter-laden'))
    anthropic.reply(gated.reply)
    const first = parse(luca, parseBody('Vogelfutter in der Landi.'))
    await waitFor(() => anthropic.calls.length === 1)

    const mine = await parse(luca, parseBody('Noch etwas anderes.'))
    expect(mine.status).toBe(409)
    expect(mine.body.code).toBe('DICTATION_BUSY')
    const theirs = await parse(partner, parseBody('Etwas im anderen Mandanten.'))
    expect(theirs.status).toBe(409)
    expect(theirs.body.code).toBe('DICTATION_BUSY')

    gated.release()
    expect((await first).status).toBe(200)
    expect(anthropic.calls).toHaveLength(1)
    // Die abgewiesenen Aufrufe hinterlassen keine Zeile.
    expect(await runRows(harness)).toHaveLength(1)
  })

  it('Nach dem Aufteilen steht der Diktattext in keiner Tabelle; gespeicherte Satzteile höchstens 60 Zeichen', async () => {
    anthropic.reply(messreiheReply('d28-langes-diktat'))
    const marker = 'Kennwort Wolkenkratzer-Pfannkuchen-Expedition'
    const text = `${messreiheCase('d28-langes-diktat').text} ${marker}.`
    const result = await parseOk(luca, parseBody(text))
    expect(result.cards).toHaveLength(10)

    const stored = await dictationTablesAsText(harness)
    expect(stored).not.toContain('Wolkenkratzer')
    expect(stored).not.toContain(text.slice(0, 80))
    // Kein langer Satz, auch nicht mit JSON-Maskierung.
    expect(stored).not.toContain(JSON.stringify(text.slice(0, 80)).slice(1, -1))

    const [row] = await harness.dataSource.query<Array<{ payload: any }>>(
      `SELECT payload FROM dictation_results`,
    )
    for (const card of row!.payload.cards) {
      expect(card.draft.fragment.length).toBeLessThanOrEqual(DICTATION_FRAGMENT_MAX_CHARS)
      expect(card.modelEntry.fragment.length).toBeLessThanOrEqual(DICTATION_FRAGMENT_MAX_CHARS)
    }
    // d28 hat Satzteile über 60 Zeichen: sie kommen gekürzt an.
    expect(
      result.cards.some((card: any) => card.draft.fragment.length === DICTATION_FRAGMENT_MAX_CHARS),
    ).toBe(true)
  })

  it('Änderungswünsche kommen als Änderungskarten (CHANGE) und werden gespeichert', async () => {
    // Antwort der Messreihe vom 02.12.2026, vor der Erweiterung: ohne changeOp.
    anthropic.reply(messreiheReply('d32-neu-und-aenderung-gemischt'))
    const body = parseBody(messreiheCase('d32-neu-und-aenderung-gemischt').text)
    const result = await parseOk(luca, body)
    expect(result.cards.map((card: any) => card.draft.kind)).toEqual(['EVENT', 'CHANGE', 'ITEM'])
    expect(result.cards[1].draft).toMatchObject({
      kind: 'CHANGE',
      op: null,
      targetState: 'NONE',
      query: { title: 'Bananen als erledigt abhaken' },
    })
    const again = await parseOk(luca, body)
    expect(again.cards[1].draft.kind).toBe('CHANGE')
    expect(anthropic.calls).toHaveLength(1)
  })

  it('nichts zu erfassen: leere Karten sind ein Ergebnis und zählen', async () => {
    anthropic.reply(messreiheReply('d29-nichts-zu-erfassen'))
    const result = await parseOk(luca, parseBody(messreiheCase('d29-nichts-zu-erfassen').text))
    expect(result.cards).toEqual([])
    expect(result.usedToday).toBe(1)
  })

  it('kaputter Rumpf → 400, ohne Aufruf und ohne Zeile', async () => {
    const empty = await parse(luca, parseBody('   '))
    expect(empty.status).toBe(400)
    const long = await parse(luca, parseBody('a'.repeat(DICTATION_MAX_TEXT_CHARS + 1)))
    expect(long.status).toBe(400)
    const noUuid = await parse(luca, { ...parseBody('Text'), parseId: 'keine-uuid' })
    expect(noUuid.status).toBe(400)
    expect(anthropic.calls).toHaveLength(0)
    expect(await runRows(harness)).toHaveLength(0)
  })

  it('VIEWER → 403, ohne Aufruf und ohne Zeile', async () => {
    await makeViewer(luca)
    const response = await parse(luca, parseBody('Vogelfutter in der Landi.'))
    expect(response.status).toBe(403)
    expect(anthropic.calls).toHaveLength(0)
    expect(await runRows(harness)).toHaveLength(0)
  })

  it('fremder Mandant liest kein Ergebnis (410) und löst keinen Aufruf aus', async () => {
    const partner = await inviteUser(harness, luca)
    anthropic.reply(messreiheReply('d17-unbekannter-laden'))
    const body = parseBody('Vogelfutter in der Landi.')
    await parseOk(luca, body)

    const foreign = await parse(partner, body)
    expect(foreign.status).toBe(410)
    expect(foreign.body.code).toBe('DICTATION_RESULT_EXPIRED')
    expect(JSON.stringify(foreign.body)).not.toContain('Vogelfutter')
    expect(anthropic.calls).toHaveLength(1)
  })
})

describe('Ergebnis 24 Stunden und Aufräumen', () => {
  async function expire(parseId: string): Promise<void> {
    await harness.dataSource.query(
      `UPDATE dictation_results
          SET created_at = now() - interval '25 hours', expires_at = now() - interval '1 hour'
        WHERE parse_id = $1`,
      [parseId],
    )
  }

  it('nach 24 Stunden → 410, ohne neuen Aufruf', async () => {
    anthropic.reply(messreiheReply('d17-unbekannter-laden'))
    const body = parseBody('Vogelfutter in der Landi.')
    await parseOk(luca, body)
    await expire(body.parseId)

    const late = await parse(luca, body)
    expect(late.status).toBe(410)
    expect(late.body.code).toBe('DICTATION_RESULT_EXPIRED')
    expect(anthropic.calls).toHaveLength(1)
  })

  it('der Aufräumauftrag löscht abgelaufene Ergebnisse; dictation_runs bleibt', async () => {
    expect(QUEUES.dictationCleanup).toBe('dictation.cleanup')
    anthropic.reply(
      messreiheReply('d17-unbekannter-laden'),
      messreiheReply('d29-nichts-zu-erfassen'),
    )
    const old = parseBody('Vogelfutter in der Landi.')
    const fresh = parseBody('Nichts.')
    await parseOk(luca, old)
    await parseOk(luca, fresh)
    await expire(old.parseId)

    const purged = await harness.app.get(DictationResultsService).purgeExpired()
    expect(purged).toBe(1)
    const left = await harness.dataSource.query<Array<{ parse_id: string }>>(
      `SELECT parse_id FROM dictation_results`,
    )
    expect(left.map((row) => row.parse_id)).toEqual([fresh.parseId])
    expect(await runRows(harness)).toHaveLength(2)
    // Das frische Ergebnis ist weiter abholbar, das alte nicht.
    expect((await parse(luca, fresh)).status).toBe(200)
    expect((await parse(luca, old)).status).toBe(410)
    expect(await harness.app.get(DictationResultsService).purgeExpired()).toBe(0)
  })

  it('abgestürzte PENDING-Zeile: älter als 5 min → 410, jünger → 409', async () => {
    const stale = randomUUID()
    const fresh = randomUUID()
    await harness.dataSource.query(
      `INSERT INTO dictation_runs (parse_id, workspace_id, user_id, model, created_at)
       VALUES ($1, $3, $4, 'claude-sonnet-5-5', now() - interval '6 minutes'),
              ($2, $3, $4, 'claude-sonnet-5-5', now() - interval '1 minute')`,
      [stale, fresh, luca.workspaceId, luca.userId],
    )
    const old = await parse(luca, { ...parseBody('Text'), parseId: stale })
    expect(old.status).toBe(410)
    expect(old.body.code).toBe('DICTATION_RESULT_EXPIRED')
    const running = await parse(luca, { ...parseBody('Text'), parseId: fresh })
    expect(running.status).toBe(409)
    expect(running.body.code).toBe('DICTATION_BUSY')
    expect(anthropic.calls).toHaveLength(0)
  })
})

describe('Fehler der KI', () => {
  async function failing(
    replies: FakeAnthropicReply[],
    expected: { status: number; code: string; outcome: string; calls: number },
  ): Promise<string> {
    const before = anthropic.calls.length
    anthropic.reply(...replies)
    const body = parseBody('Morgen um halb drei Zahnarzt.')
    const response = await parse(luca, body)
    expect(response.status, JSON.stringify(response.body)).toBe(expected.status)
    expect(response.body.code).toBe(expected.code)
    expect(typeof response.body.message).toBe('string')
    expect(anthropic.calls.length - before).toBe(expected.calls)
    const [row] = await harness.dataSource.query<
      Array<{ outcome: string; error_code: string | null; finished_at: Date | null }>
    >(`SELECT outcome, error_code, finished_at FROM dictation_runs WHERE parse_id = $1`, [
      body.parseId,
    ])
    expect(row).toMatchObject({ outcome: expected.outcome, error_code: expected.code })
    expect(row!.finished_at).not.toBeNull()
    return body.parseId
  }

  it('Codes 402/503/504/500/422 kommen als `code` an; gezählt wird nur, was Claude erreicht hat', async () => {
    await failing([errorReply(402, 'billing_error')], {
      status: 402,
      code: 'DICTATION_BUDGET_EXHAUSTED',
      outcome: 'ERROR',
      calls: 1,
    })
    await failing(
      [errorReply(429, 'rate_limit_error', { errorCode: 'enforced_spend_limit_reached' })],
      { status: 402, code: 'DICTATION_BUDGET_EXHAUSTED', outcome: 'ERROR', calls: 1 },
    )
    await failing([errorReply(529, 'overloaded_error'), errorReply(529, 'overloaded_error')], {
      status: 503,
      code: 'DICTATION_UNAVAILABLE',
      outcome: 'NOT_SENT',
      calls: 2,
    })
    await failing([connectionErrorReply('ECONNREFUSED'), connectionErrorReply('ECONNREFUSED')], {
      status: 503,
      code: 'DICTATION_UNAVAILABLE',
      outcome: 'NOT_SENT',
      calls: 2,
    })
    await failing([errorReply(504, 'timeout_error')], {
      status: 504,
      code: 'DICTATION_TIMEOUT',
      outcome: 'TIMEOUT',
      calls: 1,
    })
    await failing([errorReply(401, 'authentication_error')], {
      status: 500,
      code: 'DICTATION_MISCONFIGURED',
      outcome: 'ERROR',
      calls: 1,
    })
    await failing([refusalReply('cyber')], {
      status: 422,
      code: 'DICTATION_UNPARSABLE',
      outcome: 'REFUSED',
      calls: 1,
    })
    await failing([messageReply({ content: [{ type: 'text', text: 'kein JSON' }] })], {
      status: 422,
      code: 'DICTATION_UNPARSABLE',
      outcome: 'UNPARSABLE',
      calls: 1,
    })
    await failing([maxTokensReply()], {
      status: 422,
      code: 'DICTATION_TOO_LONG',
      outcome: 'MAX_TOKENS',
      calls: 1,
    })

    // Gezählt: TIMEOUT, REFUSED, UNPARSABLE, MAX_TOKENS. Nicht: ERROR, NOT_SENT.
    expect((await status()).usedToday).toBe(4)
  })

  it('529, dann Erfolg: einmal wiederholt, 200', async () => {
    anthropic.reply(
      errorReply(529, 'overloaded_error'),
      entriesReply([{ kind: 'PURCHASE', title: 'Vogelfutter', fragment: 'Vogelfutter' }]),
    )
    const result = await parseOk(luca, parseBody('Vogelfutter.'))
    expect(result.cards).toHaveLength(1)
    expect(anthropic.calls).toHaveLength(2)
    expect((await runRows(harness))[0]!.outcome).toBe('OK')
  })

  it('Wiederholung nach TIMEOUT mit derselben parseId: wieder 504, ohne Aufruf', async () => {
    const parseId = await failing([errorReply(504, 'timeout_error')], {
      status: 504,
      code: 'DICTATION_TIMEOUT',
      outcome: 'TIMEOUT',
      calls: 1,
    })
    const again = await parse(luca, { ...parseBody('Morgen um halb drei Zahnarzt.'), parseId })
    expect(again.status).toBe(504)
    expect(again.body.code).toBe('DICTATION_TIMEOUT')
    expect(anthropic.calls).toHaveLength(1)
    expect((await status()).usedToday).toBe(1)
  })
})

describe('Tageslimit', () => {
  /** Zeilen direkt einfügen: `count` Stück mit diesem Ausgang und Zeitpunkt. */
  async function insertRuns(
    count: number,
    outcome: string,
    createdAt: string | null = null,
  ): Promise<void> {
    const pending = outcome === 'PENDING'
    await harness.dataSource.query(
      `INSERT INTO dictation_runs
              (parse_id, workspace_id, user_id, model, outcome, error_code, created_at, finished_at)
       SELECT gen_random_uuid(), $1, $2, 'claude-sonnet-5-5', $3::text,
              CASE $3::text WHEN 'OK' THEN NULL WHEN 'PENDING' THEN NULL
                            WHEN 'NOT_SENT' THEN 'DICTATION_UNAVAILABLE'
                            WHEN 'TIMEOUT' THEN 'DICTATION_TIMEOUT'
                            ELSE 'DICTATION_MISCONFIGURED' END,
              coalesce($4::timestamptz, now()),
              CASE WHEN $5::boolean THEN NULL ELSE coalesce($4::timestamptz, now()) END
         FROM generate_series(1, $6::int)`,
      [luca.workspaceId, luca.userId, outcome, createdAt, pending, count],
    )
  }

  it('zählt PENDING und TIMEOUT, nicht NOT_SENT und ERROR; ab Zürcher Mitternacht; bei 50 → 429 ohne neue Zeile', async () => {
    // Mi 02.12.2026 00:00 Zürich = 01.12. 23:00 UTC.
    await insertRuns(46, 'OK')
    await insertRuns(1, 'OK', '2026-12-01T23:00:00Z') // genau Mitternacht: zählt
    await insertRuns(2, 'OK', '2026-12-01T22:59:59Z') // Vortag: zählt nicht
    await insertRuns(1, 'TIMEOUT')
    await insertRuns(3, 'NOT_SENT')
    await insertRuns(3, 'ERROR')
    // Abgestürzt (älter als 5 min, sonst wäre es BUSY): zählt weiter.
    await insertRuns(1, 'PENDING', new Date(Date.now() - 10 * 60_000).toISOString())

    expect(await status()).toMatchObject({ usedToday: 49, dailyLimit: 50 })

    anthropic.reply(messreiheReply('d17-unbekannter-laden'))
    const fiftieth = await parseOk(luca, parseBody('Vogelfutter in der Landi.'))
    expect(fiftieth).toMatchObject({ usedToday: 50, dailyLimit: 50 })

    const rowsBefore = (await runRows(harness)).length
    const over = await parse(luca, parseBody('Noch eins.'))
    expect(over.status).toBe(429)
    expect(over.body.code).toBe('DICTATION_DAILY_LIMIT')
    expect(over.body.message).toContain('50')
    expect((await runRows(harness)).length).toBe(rowsBefore)
    expect(anthropic.calls).toHaveLength(1)

    // Ein Ergebnis abholen geht auch am Limit (keine neue Zählung).
    const fetched = await parse(luca, { ...parseBody('egal'), parseId: fiftieth.parseId })
    expect(fetched.status).toBe(200)
    expect(fetched.body.usedToday).toBe(50)
  })

  it('das Limit gilt für die ganze Installation', async () => {
    const partner = await inviteUser(harness, luca)
    await insertRuns(50, 'OK')
    const over = await parse(partner, parseBody('Etwas im anderen Mandanten.'))
    expect(over.status).toBe(429)
    expect((await status(partner)).usedToday).toBe(50)
    expect(anthropic.calls).toHaveLength(0)
  })
})
