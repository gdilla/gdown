import js from '@eslint/js'
import pluginVue from 'eslint-plugin-vue'
import vueTsConfig from '@vue/eslint-config-typescript'
import prettier from 'eslint-config-prettier'

export default [
  {
    ignores: ['dist/**', 'src-tauri/**', 'node_modules/**', 'src/**/*.d.ts'],
  },
  js.configs.recommended,
  ...pluginVue.configs['flat/recommended'],
  ...vueTsConfig(),
  prettier,
  {
    files: ['src/**/*.{ts,vue}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      'no-unused-vars': 'off',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      // prettier-ignore
      'no-restricted-imports': ['error', { paths: [{ name: '@tauri-apps/api/core', importNames: ['invoke'], message: 'Call the backend through src/backend.ts.' }] }],
      'vue/multi-word-component-names': 'off',
      'vue/use-v-on-exact': 'warn',
      'vue/return-in-computed-property': 'warn',
    },
  },
  { files: ['src/backend.ts', 'src/__tests__/**'], rules: { 'no-restricted-imports': 'off' } },
]
