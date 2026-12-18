import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { fingerprint } from './plan-format.mjs';

const manifest=readFileSync(new URL('../junit-lifecycle-cache-freeze.json',import.meta.url),'utf8').replaceAll('\r\n','\n');
export const freezeId=fingerprint(manifest);
assert.equal(freezeId,'9e7ada2c7a09a1c626647b3f70ab8cd8c2fb7a9882748c866542abcc6173b1cb');
const files=JSON.parse(gunzipSync(readFileSync(new URL('../fixtures/junit-cache/source-v3-cache.json.gz',import.meta.url))));
assert.deepEqual(Object.fromEntries(Object.entries(files).map(([k,s])=>[k,fingerprint(s)])),JSON.parse(manifest).files);
console.log('Verified archived v3 cache implementation',Object.keys(files).length,freezeId);
