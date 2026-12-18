import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { fingerprint } from './plan-format.mjs';

const manifest=readFileSync(new URL('../junit-lifecycle-freeze.json',import.meta.url),'utf8').replaceAll('\r\n','\n');
export const freezeId=fingerprint(manifest);
assert.equal(freezeId,'640528a676c8220439169f73a9dd1f2f1258fe8964d9ffd3d0f5fc783f55bee2');
const files=JSON.parse(gunzipSync(readFileSync(new URL('../fixtures/junit-lifecycle/source-v3.json.gz',import.meta.url))));
assert.deepEqual(Object.fromEntries(Object.entries(files).map(([k,s])=>[k,fingerprint(s)])),JSON.parse(manifest).files);
console.log('Verified archived v3 implementation',Object.keys(files).length,freezeId);
