import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default [
  { ignores: [
    '**/dist/**', '**/node_modules/**', '**/.data/**', '**/coverage/**',
    'examples/cocos-signal/client/**',
    'examples/cocos-signal/creator/build/**',
    'examples/cocos-signal/creator/temp/**',
    'examples/cocos-signal/creator/library/**',
    'examples/cocos-signal/creator/local/**',
  ] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['**/*.{js,mjs,cjs,ts,tsx}'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
];
