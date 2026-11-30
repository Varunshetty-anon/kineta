import eslintConfig from '@electron-toolkit/eslint-config'
import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier'

export default [
  { ignores: ['**/node_modules', '**/dist', '**/out', '_legacy_v1/**'] },
  eslintConfig,
  eslintConfigPrettier,
  {
    rules: {
      // gene/variant factories are written as (r) => ({...}) on purpose, even when r is unused
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }]
    }
  }
]
