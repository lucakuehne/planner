import swc from 'unplugin-swc'
import { defineConfig } from 'vitest/config'

/**
 * Vitest nutzt esbuild/oxc, und beide koennen `emitDecoratorMetadata` nicht.
 * NestJS und TypeORM brauchen diese Metadaten aber zur Laufzeit — deshalb
 * uebernimmt SWC die Transformation.
 */
export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    environment: 'node',
    globals: true,
    root: '.',
    /*
     * Testschutz Diktat: Kein Test erreicht die Anthropic-API oder den echten
     * Schlüssel aus der .env. Ein gesetzter (auch leerer) Wert wird von
     * `loadDotEnv()` nicht überschrieben (dotenv ohne `override`). Beweis in
     * `src/dictation/dictation-network-guard.spec.ts`.
     */
    env: {
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_AUTH_TOKEN: '',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
      // Testschutz Mikrofon: nie der echte Deepgram-Schlüssel aus der .env
      // (Beweis in `src/dictation/voice/deepgram-network-guard.spec.ts`).
      DEEPGRAM_API_KEY: '',
    },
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
