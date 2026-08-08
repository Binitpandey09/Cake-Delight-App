'use strict';

/**
 * Root ESLint flat configuration (ESLint 9).
 *
 * This single file governs every service. Each service installs its own copy of
 * `eslint` / `prettier` / `eslint-config-prettier` and runs `eslint src tests`
 * from its own directory; ESLint walks up the directory tree and finds this file.
 *
 * Target: Node.js 20, ES2022, CommonJS modules.
 */

const prettierConfig = require('eslint-config-prettier');

/** Globals available in a CommonJS Node.js module. */
const nodeGlobals = {
  __dirname: 'readonly',
  __filename: 'readonly',
  Buffer: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
  clearImmediate: 'readonly',
  clearInterval: 'readonly',
  clearTimeout: 'readonly',
  console: 'readonly',
  exports: 'writable',
  fetch: 'readonly',
  global: 'readonly',
  module: 'writable',
  process: 'readonly',
  require: 'readonly',
  setImmediate: 'readonly',
  setInterval: 'readonly',
  setTimeout: 'readonly',
  structuredClone: 'readonly',
};

/** Globals injected by the Jest test runner. */
const jestGlobals = {
  afterAll: 'readonly',
  afterEach: 'readonly',
  beforeAll: 'readonly',
  beforeEach: 'readonly',
  describe: 'readonly',
  expect: 'readonly',
  it: 'readonly',
  jest: 'readonly',
  test: 'readonly',
};

module.exports = [
  {
    ignores: ['**/node_modules/**', '**/coverage/**', '**/dist/**'],
  },

  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: nodeGlobals,
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    rules: {
      // No unused variables. `_`-prefixed names are intentional placeholders,
      // which Express needs for the 4-arity error handler signature.
      'no-unused-vars': [
        'error',
        {
          args: 'after-used',
          argsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
        },
      ],

      // Prefer const over let wherever the binding is never reassigned.
      'prefer-const': ['error', { destructuring: 'all' }],
      'no-var': 'error',

      // All logging goes through the pino logger, never console.
      'no-console': 'warn',

      // Consistent import ordering. Applies to ESM `import` declarations; the
      // ordering convention for CommonJS `require` calls is documented in
      // docs/conventions.md and applied by hand.
      'sort-imports': ['error', { ignoreCase: true, ignoreDeclarationSort: false }],

      eqeqeq: ['error', 'always'],
      'no-throw-literal': 'error',
      'no-return-await': 'error',
    },
  },

  {
    files: ['**/tests/**/*.js', '**/*.test.js'],
    languageOptions: {
      globals: { ...nodeGlobals, ...jestGlobals },
    },
  },

  // Must stay last: turns off every core rule that conflicts with Prettier.
  prettierConfig,
];
