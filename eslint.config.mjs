// ESLint for the site's js/ files. They are classic scripts sharing one global scope (see README, Contributing),
// so every top-level name from every file is declared as a global here; tools/check_code.py separately fails on
// two files declaring the same name. Run by .github/workflows/lint.yml.
import js from '@eslint/js';
import globals from 'globals';
import { readFileSync } from 'node:fs';

const shared = JSON.parse(readFileSync('eslint-globals.json', 'utf8')); // written by: python3 tools/check_code.py --globals

export default [
  { ignores: ['dist/**', 'data/**', 'tests/**', 'tools/**', 'eslint.config.mjs'] },
  js.configs.recommended,
  {
    files: ['js/**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'script', globals: { ...globals.browser, ...shared } },
    rules: {
      'no-unused-vars': 'off', // names are used across files, which ESLint can't see
      'no-redeclare': ['error', { builtinGlobals: false }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-useless-escape': 'warn',
      'no-cond-assign': ['error', 'except-parens'],
      eqeqeq: ['warn', 'smart'],
    },
  },
];
