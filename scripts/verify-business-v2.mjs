import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { fingerprint } from './plan-format.mjs';

// The historic study describes the December 15 build, not the current engine.
const manifest = readFileSync(new URL('../business-junit-freeze.json', import.meta.url), 'utf8').replaceAll('\r\n','\n');
assert.equal(fingerprint(manifest), 'cd42810ecef8391d08549cc5bc8cc0f3e799b486578eb9b844e85199ffc214ee');
const sources = JSON.parse(gunzipSync(readFileSync(new URL('../fixtures/business-junit/source-v2.json.gz', import.meta.url))));
assert.deepEqual(Object.fromEntries(Object.entries(sources).map(([path, source]) => [path, fingerprint(source)])), JSON.parse(manifest).files);
export const libraryHash = fingerprint(sources['scripts/junit-libraries.json']);
console.log('Verified archived v2 sources', Object.keys(sources).length);
