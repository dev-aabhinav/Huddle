// One ESLint "flat config" for the whole monorepo. Each object applies to the files it matches;
// later objects override earlier ones.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/coverage/**',
      '**/node_modules/**',
      'bench/results/**',
      'playwright-report/**',
      'test-results/**',
    ],
  },

  // Baseline rules for all JS/TS: likely bugs (unused variables, unreachable code, ...).
  js.configs.recommended,
  ...tseslint.configs.recommended,

  // Server and tooling: Node.js globals (process, Buffer, ...).
  {
    files: ['server/**/*.ts', 'bench/**/*.{js,ts,mts}', 'e2e/**/*.ts', '*.{js,ts}'],
    languageOptions: { globals: globals.node },
  },

  // Client: browser globals plus the React rules.
  {
    files: ['client/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      // rules-of-hooks: hooks only at the top level of components (React relies on call order).
      // exhaustive-deps: warns when a useEffect forgets a value it reads (stale data bugs).
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },

  // Allow intentionally unused parameters/variables when their name starts with "_".
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },

  // Must be last: turns off formatting rules that would fight Prettier.
  prettier,
);
