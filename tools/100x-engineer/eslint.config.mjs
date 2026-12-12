import js from '@eslint/js';

// Node's globals, written out so linting needs no second package. A name used here that Node does not have fails the run.
const node = { process: "readonly", console: "readonly", Buffer: "readonly", URL: "readonly", URLSearchParams: "readonly", setTimeout: "readonly", clearTimeout: "readonly", setInterval: "readonly", clearInterval: "readonly", setImmediate: "readonly", clearImmediate: "readonly", fetch: "readonly", Headers: "readonly", Request: "readonly", Response: "readonly", FormData: "readonly", Blob: "readonly", File: "readonly", structuredClone: "readonly", TextEncoder: "readonly", TextDecoder: "readonly", AbortController: "readonly", AbortSignal: "readonly", performance: "readonly", queueMicrotask: "readonly", crypto: "readonly", globalThis: "readonly", __dirname: "readonly", __filename: "readonly", require: "readonly", module: "readonly", exports: "readonly", WebSocket: "readonly", EventSource: "readonly", ReadableStream: "readonly" };
// The page side: a few files build JavaScript that runs inside the browser, where these exist and Node does not have them.
const browser = { document: "readonly", window: "readonly", navigator: "readonly", getComputedStyle: "readonly", getSelection: "readonly", CSS: "readonly", innerHeight: "readonly", innerWidth: "readonly", requestAnimationFrame: "readonly", Image: "readonly", MutationObserver: "readonly", Element: "readonly", Node: "readonly" };
// A script a browser runs on a page the project did not write, with the page's own storage in reach.
const pageScript = { ...browser, localStorage: "readonly", sessionStorage: "readonly" };

export default [
  // Vendored third-party code is kept as its authors wrote it, so the repo's own style does not apply to it.
  { ignores: ['vendor/**'] },
  js.configs.recommended,
  {
    files: ['**/*.mjs'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: node },
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    files: ['lib/matrix.mjs', 'lib/page-checks.mjs', 'scripts/readme-banners.mjs', 'scripts/readme-picture.mjs', 'test/morning.test.mjs', 'test/report-page.test.mjs'],
    languageOptions: { globals: browser },
  },
  {
    files: ['skills/100x/assets/*.js', 'test/fixtures/module-page/main.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'script', globals: pageScript },
  },
];
