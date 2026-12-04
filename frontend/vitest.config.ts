import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'

/**
 * Nur für reine Logik, die ohne Browser prüfbar ist — allen voran die
 * Routentabelle. Komponententests stehen bewusst nicht im Umfang; dafür ist
 * Playwright vorgesehen.
 */
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    include: ['src/**/*.spec.ts'],
  },
})
