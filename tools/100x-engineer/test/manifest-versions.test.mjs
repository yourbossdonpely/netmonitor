import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT } from './helpers.mjs';

const read = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const { version } = read('package.json');

// The manifests that npm run plugin does not write. The one in plugins/100x is made from package.json and is checked by the plugin test.
// A release changes these by hand, and 0.1.4 and 0.1.5 each had seven of them to change. Nothing else said that one was missed.
const manifests = fs.readdirSync(ROOT, { withFileTypes: true })
  .filter((entry) => (entry.isDirectory() && /^\.[\w-]*plugin$/.test(entry.name)) || entry.name === 'plugin.json')
  .flatMap((entry) => (entry.isDirectory() ? [path.join(entry.name, 'plugin.json')] : [entry.name]))
  .filter((rel) => fs.existsSync(path.join(ROOT, rel)))
  .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

test('every plugin manifest that a release changes by hand names the version of package.json', () => {
  assert.ok(manifests.length >= 6, `the manifests are found: ${manifests.join(', ')}`);
  for (const rel of manifests) assert.equal(read(rel).version, version, `${rel} says the version of package.json`);
  const market = read('.claude-plugin/marketplace.json');
  assert.ok(market.plugins.length >= 1, 'the marketplace lists the plugin');
  for (const plugin of market.plugins) assert.equal(plugin.version, version, `the marketplace lists ${plugin.name} at the version of package.json`);
});
