import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import * as source from '../src/test-api.mjs';
const require = createRequire(import.meta.url);
const bundle = require('../quark-drive-subtitles.user.js');
const root = fileURLToPath(new URL('../', import.meta.url));
assert.deepEqual(Object.keys(source).sort(), Object.keys(bundle).sort());
for (const name of Object.keys(source)) assert.equal(source[name].toString(), bundle[name].toString(), name);
console.log(`PASS: all ${Object.keys(source).length} public functions identical in native ES modules and release.`);
// Ensure the browser dependency graph resolves as real ES modules without executing playback.
globalThis.document = { documentElement: {} };
globalThis.localStorage = { getItem() { return null; } };
const browser = await import('../src/browser/start.mjs');
assert.equal(typeof browser.startBrowser, 'function');
console.log('PASS: native browser module graph resolves.');
const tests = ['core', 'export', 'conversion', 'scale', 'ass-fonts', 'wvtt', 'ttml', 'external-cache', 'edge-cases', 'cache-coverage', 'scheduler', 'preload'];
for (const target of ['source','bundle']) {
    for (const test of tests) {
        console.log(`\n--- ${target}: ${test} ---`);
        const result = spawnSync(process.execPath, [`tests/${test}.cjs`], {
            cwd: root, stdio: 'inherit', env: {...process.env, QDS_TEST_TARGET:target}
        });
        if (result.status !== 0) process.exit(result.status || 1);
    }
}
console.log('\n--- bundle: renderer cache adapter ---');
const result = spawnSync(process.execPath, ['tests/cache.cjs'], {cwd:root,stdio:'inherit'});
if (result.status !== 0) process.exit(result.status || 1);
console.log('\nAll unit suites passed.');
