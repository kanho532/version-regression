import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { importIsolated } from './surefire.mjs';

const file = resolve(process.argv[2]);
const manifest = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const pairs = manifest.pairs.map(pair => ({ ...pair,
  junit: resolve(dirname(file), pair.junit), jacoco: resolve(dirname(file), pair.jacoco) }));
console.log(JSON.stringify(importIsolated({ ...manifest, pairs }), null, 2));
