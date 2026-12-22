import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { fingerprint } from './plan-format.mjs';

const manifest=readFileSync(new URL('../junit-author-freeze.json',import.meta.url),'utf8').replaceAll('\r\n','\n');
export const freezeId=fingerprint(manifest);
assert.equal(freezeId,'59cfc249ab962eb4a86f0e6b789b051f780cd52e1042a55cf1fd494aa772544d');
const files=JSON.parse(gunzipSync(readFileSync(new URL('../fixtures/junit-author/source-author.json.gz',import.meta.url))));
assert.deepEqual(Object.fromEntries(Object.entries(files).map(([k,s])=>[k,fingerprint(s)])),JSON.parse(manifest).files);
console.log('Verified archived author implementation',Object.keys(files).length,freezeId);
