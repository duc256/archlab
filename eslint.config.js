import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const banned = (object, property) => ({ object, property, message: 'The engine must be deterministic.' });

export default tseslint.config(
  { ignores: ['dist', 'distribution', 'src/domain/generated', 'evidence', 'handoff', 'test-results', 'playwright-report'] },
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  { files: ['src/app/**/*.tsx'], ...reactHooks.configs.flat.recommended },
  { files: ['**/*.mjs', '*.js'], languageOptions: { globals: globals.node } },
  {
    // The mathematical engine must not know about React, browsers, wall clocks or randomness.
    files: ['src/domain/**/*.ts', 'src/engine/**/*.ts', 'src/workspace/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['react', 'react-dom', 'react/*', 'react-dom/*', '**/app/**', '**/worker/**', 'node:*'], message: 'Core code is standalone.' }] },
      ],
      'no-restricted-globals': ['error', 'Date', 'performance', 'setTimeout', 'setInterval', 'fetch', 'window', 'self', 'document'],
      'no-restricted-properties': ['error', banned('Math', 'random')],
    },
  },
);
