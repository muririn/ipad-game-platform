import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['prototypes/story-rpg/station3d/game.js'],
    languageOptions: {
      globals: {
        addEventListener: 'readonly',
        devicePixelRatio: 'readonly',
        document: 'readonly',
        matchMedia: 'readonly',
        requestAnimationFrame: 'readonly',
      },
    },
    // Keep the pinned renderer byte-for-byte identical to its reviewed source.
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', {
        varsIgnorePattern: '^(block|clamp)$',
        argsIgnorePattern: '^now$',
      }],
    },
  },
  {
    files: ['prototypes/story-rpg/station3d/portal.js'],
    languageOptions: {
      globals: {
        clearTimeout: 'readonly',
        document: 'readonly',
        setTimeout: 'readonly',
        window: 'readonly',
      },
    },
    // A failed overlay disposer must not block the return to the 2D game.
    rules: { 'no-empty': ['error', { allowEmptyCatch: true }] },
  },
  {
    files: ['prototypes/story-rpg/finale242/game.mjs'],
    languageOptions: {
      globals: {
        addEventListener: 'readonly',
        cancelAnimationFrame: 'readonly',
        devicePixelRatio: 'readonly',
        document: 'readonly',
        localStorage: 'readonly',
        requestAnimationFrame: 'readonly',
        window: 'readonly',
      },
    },
  },
  {
    files: ['prototypes/story-rpg/finale242/finale.mjs'],
    // The standalone state model stays playable when storage is absent or blocked.
    rules: { 'no-empty': ['error', { allowEmptyCatch: true }] },
  },
);
