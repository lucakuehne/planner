import { defineConfig } from 'tsup'

export default defineConfig((options) => ({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  // Im Watch-Modus NICHT aufraeumen: sonst ist dist beim Start kurz
  // geloescht und der parallel hochfahrende Vite-Server kann
  // @planner/shared nicht aufloesen.
  clean: !options.watch,
  target: 'es2023',
  // Luxon und Zod bleiben extern: sie werden von backend/frontend ohnehin
  // mitgebracht, doppeltes Bündeln würde zwei Instanzen erzeugen.
  external: ['luxon', 'zod'],
  /*
   * rrule wird MITGEBÜNDELT — und das ist keine Geschmacksfrage.
   *
   * rrule 2.8 hat kein `exports`-Feld; Node löst es deshalb über `main` auf
   * und behandelt es als CommonJS. Bliebe es extern, stünde im ESM-Bau von
   * `@planner/shared` ein `import { rrulestr } from 'rrule'`, und jeder
   * Node-ESM-Verbraucher bekäme „does not provide an export named
   * 'rrulestr'". Bündler kämen damit zurecht, ein reiner Node-Prozess nicht —
   * und genau der ist es, der später Migrationen, Skripte und Jobs ausführt.
   *
   * Eingebündelt ist die Frage weg: die Bibliothek steckt im Bau und wird
   * nicht mehr aufgelöst. Zwei Instanzen kann es nicht geben, weil sie
   * ausserhalb von `/shared` niemand direkt benutzt (ESLint erzwingt es).
   */
  noExternal: ['rrule'],
}))
