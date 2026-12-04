/**
 * Das falsche Anthropic für API-Tests (`docs/spec-diktat.md`, 2.3, 7.4).
 *
 * Die Umsetzung liegt in `src/dictation/dictation-fake-anthropic.ts`, weil die
 * Unit-Tests unter `src` sie ebenfalls brauchen und Dateien unter `src` nichts
 * aus `test` importieren dürfen (`rootDir`). Hier wird sie nur weitergereicht.
 *
 * Gebrauch in einem API-Test, **vor** `startApiHarness()`:
 *
 * ```ts
 * process.env.ANTHROPIC_API_KEY = 'sk-ant-test-nicht-echt'
 * const anthropic = new FakeAnthropic()
 * setDictationTestFetch(anthropic.fetch)
 * anthropic.reply(entriesReply([{ kind: 'TASK', title: 'Formular unterschreiben' }]))
 * ```
 */
export * from '../src/dictation/dictation-fake-anthropic'
