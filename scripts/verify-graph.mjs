import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { fingerprint } from './plan-format.mjs';

const manifest=readFileSync(new URL('../junit-graph-freeze.json',import.meta.url),'utf8').replaceAll('\r\n','\n');
export const freezeId=fingerprint(manifest);
assert.equal(freezeId,'1db222d871906faf3ef873661c690fc656ca20e99f15ffec3c05af9730b72644');
const files=JSON.parse(gunzipSync(readFileSync(new URL('../fixtures/junit-graph/source-graph.json.gz',import.meta.url))));
assert.deepEqual(Object.fromEntries(Object.entries(files).map(([k,s])=>[k,fingerprint(s)])),JSON.parse(manifest).files);
console.log('Verified archived graph implementation',Object.keys(files).length,freezeId);
