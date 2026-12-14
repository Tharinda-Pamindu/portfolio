import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    rules: {
      'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]' }],
    },
  },
  {
    // `api/`, `lib/` and `middleware.js` run on Vercel's Node runtime, not in the browser: they need
    // Node globals (`process`, `Buffer`) and have no React in them. Without this override every
    // `process.env` read is reported as no-undef.
    files: ['api/**/*.js', 'lib/**/*.js', 'middleware.js'],
    languageOptions: {
      globals: globals.node,
      sourceType: 'module',
    },
  },
])
