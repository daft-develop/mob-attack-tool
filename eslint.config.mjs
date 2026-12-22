import globals from 'globals'
import pluginJs from '@eslint/js'
import foundryGlobals from './eslint-config-foundry.js'
import stylistic from '@stylistic/eslint-plugin'

/** @type {import('eslint').Linter.Config[]} */
export default [
  {
    // build/test output isn't source; ESLint's flat config doesn't read .gitignore
    ignores: ['foundry.js', 'foundry/**/*', 'test-results/**', 'playwright-report/**', 'coverage/**'],
  },
  {
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    plugins: {
      '@sytlistic': stylistic,
    },
  },
  ...foundryGlobals,
  pluginJs.configs.recommended,
  stylistic.configs.customize({
    flat: true,
    indent: 2,
    quotes: 'single',
    semi: false,
  }),
]
