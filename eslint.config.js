import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import vue from 'eslint-plugin-vue'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      'frontend/src/api/schema.d.ts',
      'backend/openapi.json',
      '**/playwright-report/**',
      '**/test-results/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...vue.configs['flat/recommended'],

  {
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
      parserOptions: { ecmaVersion: 2023, sourceType: 'module' },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      // Erzwingt die im Plan festgelegte Trennung: Zeitzonen- und
      // Wiederholungslogik lebt genau einmal, naemlich in @planner/shared.
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'luxon',
              message:
                'Luxon gehoert ausschliesslich nach shared/src/time/**. Zeit- und ' +
                'Zeitzonenlogik darf nicht zweimal existieren — im Frontend date-fns ' +
                'nur zur Formatierung verwenden.',
            },
            {
              name: 'rrule',
              message:
                'rrule gehoert ausschliesslich nach shared/src/recurrence/rule.ts. ' +
                'Alles darueber rechnet mit Wanduhrzeiten und darf die Bibliothek ' +
                'nicht kennen.',
            },
          ],
        },
      ],
    },
  },

  // Die beiden Ausnahmen, und nur sie: Zeitzonenarithmetik lebt in time/,
  // die Regelauswertung in recurrence/rule.ts. Ein pauschales „in /shared ist
  // alles erlaubt" haette die Planvorgabe zur Zierde gemacht.
  {
    files: ['shared/src/time/**/*.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    files: ['shared/src/recurrence/rule.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },

  {
    files: ['backend/**/*.ts'],
    rules: {
      /*
       * `consistent-type-imports` ist im Backend GEFAEHRLICH.
       *
       * NestJS loest Abhaengigkeiten ueber `design:paramtypes` auf, das
       * `emitDecoratorMetadata` aus den Konstruktorparametern erzeugt. Wird
       * ein Typ als `import type` importiert, verschwindet die Laufzeit-
       * referenz und TypeScript schreibt `Object` in die Metadaten - die
       * Injection schlaegt dann zur Laufzeit fehl, waehrend der Typcheck
       * weiterhin gruen ist. Genau die Sorte Fehler, die spaet auffaellt.
       */
      '@typescript-eslint/consistent-type-imports': 'off',
    },
  },

  // TypeORM-Dekoratoren erzeugen ungenutzt wirkende Typen.
  {
    files: ['backend/src/**/*.entity.ts'],
    rules: { '@typescript-eslint/no-unused-vars': 'off' },
  },

  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: { parser: tseslint.parser, extraFileExtensions: ['.vue'] },
    },
    rules: {
      // Einsprachige Anwendung mit deutschen Komponentennamen wie `Button`.
      'vue/multi-word-component-names': 'off',
      'vue/require-default-prop': 'off',
    },
  },

  {
    files: ['**/*.test.ts', '**/*.spec.ts', '**/*.api-spec.ts', 'backend/test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },

  prettier,
)
