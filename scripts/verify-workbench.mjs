import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { fingerprint } from './plan-format.mjs';

const manifest=readFileSync(new URL('../junit-workbench-freeze.json',import.meta.url),'utf8').replaceAll('\r\n','\n');
export const freezeId=fingerprint(manifest);
assert.equal(freezeId,'ce024dafc1553a7b7d1cde690da61655d7a5534b6925aa6d33da40d2342c8bb6');
const files=JSON.parse(gunzipSync(readFileSync(new URL('../fixtures/junit-workbench/source-workbench.json.gz',import.meta.url))));
assert.deepEqual(Object.fromEntries(Object.entries(files).map(([k,s])=>[k,fingerprint(s)])),JSON.parse(manifest).files);
console.log('Verified archived workbench implementation',Object.keys(files).length,freezeId);
