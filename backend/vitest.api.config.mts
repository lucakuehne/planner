import swc from 'unplugin-swc'
import { defineConfig } from 'vitest/config'

/**
 * Integrationstests gegen eine echte PostgreSQL-Instanz (Testcontainers).
 * Getrennte Konfiguration, weil sie langsamer sind und nicht bei jedem
 * Speichern mitlaufen sollen.
 */
export default defineConfig({
  test: {
    include: ['test/**/*.api-spec.ts'],
    environment: 'node',
    globals: true,
    /*
     * Testschutz Diktat: Kein Test erreicht die Anthropic-API oder den echten
     * Schlüssel aus der .env (`harness.ts` ruft über `buildDataSourceOptions`
     * `loadDotEnv()` auf; ein gesetzter, auch leerer Wert wird nicht
     * überschrieben). Tests, die `parse` brauchen, setzen vor
     * `startApiHarness()` einen erfundenen Schlüssel und einen falschen
     * `fetch` über `setDictationTestFetch`. Modell und Tageslimit stehen fest,
     * damit eine lokale .env die Limit-Tests nicht verschiebt.
     */
    env: {
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_AUTH_TOKEN: '',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
      // Testschutz Mikrofon: nie der echte Deepgram-Schlüssel aus der .env
      // (Beweis in `src/dictation/voice/deepgram-network-guard.spec.ts`).
      DEEPGRAM_API_KEY: '',
      DICTATION_MODEL: 'claude-sonnet-5-5',
      DICTATION_DAILY_LIMIT: '50',
      DICTATION_VOICE_MAX_SECONDS: '300',
      DICTATION_VOICE_DAILY_MINUTES: '60',
    },
    testTimeout: 120_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
  plugins: [
    swc.vite({
      module: { type: 'es6' },
      jsc: {
        target: 'es2023',
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
      },
    }),
  ],
})
