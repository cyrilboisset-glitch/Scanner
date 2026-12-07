import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const nodeGlobals = { process: 'readonly', console: 'readonly', Buffer: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly', setInterval: 'readonly', URL: 'readonly', performance: 'readonly', __dirname: 'readonly' };
const browserGlobals = { window: 'readonly', document: 'readonly', navigator: 'readonly', location: 'readonly', history: 'readonly', console: 'readonly', performance: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly', requestAnimationFrame: 'readonly', cancelAnimationFrame: 'readonly', indexedDB: 'readonly', URL: 'readonly', Blob: 'readonly', File: 'readonly', createImageBitmap: 'readonly', speechSynthesis: 'readonly', SpeechSynthesisUtterance: 'readonly', MediaRecorder: 'readonly', ResizeObserver: 'readonly', Worker: 'readonly', OffscreenCanvas: 'readonly', ImageData: 'readonly', self: 'readonly', caches: 'readonly', fetch: 'readonly', Request: 'readonly', Response: 'readonly', globalThis: 'readonly', ShareData: 'readonly', Event: 'readonly' };

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'app/public', 'out', 'android', 'tests/e2e/out', 'tools/_scratch', 'THIRD_PARTY_LICENSES.txt'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-non-null-assertion': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-constant-condition': 'off',
      // TypeScript vérifie déjà les identifiants non définis
      'no-undef': 'off',
      '@typescript-eslint/no-unused-expressions': ['error', { allowTernary: true, allowShortCircuit: true }],
      'no-useless-assignment': 'off',
    },
  },
  { files: ['tools/**', 'tests/**', 'vite.config.ts', 'vitest.config.ts', '*.js'], languageOptions: { globals: nodeGlobals } },
  { files: ['app/**'], languageOptions: { globals: browserGlobals } },
  { files: ['app/sw.template.js'], languageOptions: { globals: { ...browserGlobals, clients: 'readonly', skipWaiting: 'readonly' } }, rules: { 'no-undef': 'off' } },
);
