import assert from 'node:assert/strict';
import './verify-lifecycle-v3.mjs';
import './verify-lifecycle-cache.mjs';
import './verify-workbench.mjs';
import './verify-graph.mjs';
import './verify-author.mjs';
import './verify-agent.mjs';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { root } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';
import { parse } from 'acorn';

const files = {};
const read = path => readFileSync(join(root,path),'utf8').replaceAll('\r\n','\n');
function visit(path) {
  if (Object.hasOwn(files,path)) return;
  const content = read(path);
  files[path] = fingerprint(content);
  if (/\.(mjs|js)$/.test(path)) {
    for (const m of parse(content,{ sourceType:'module',ecmaVersion:'latest' }).body)
      if (m.source?.value?.startsWith('.')) visit(posix.join(posix.dirname(path),m.source.value));
  }
}
for (const file of ['JUNIT_AGENT_PROTOCOL.md','scripts/agent-study.mjs','fixtures/java-agent/pom.xml',
  'fixtures/java-agent/cases.json','scripts/check-native-agent.mjs','scripts/check-agent-ui.mjs',
  'JUNIT_AUTHOR_PROTOCOL.md','scripts/author-study.mjs','scripts/check-junit-author.mjs',
  'JUNIT_CACHE_PROTOCOL.md','JUNIT_LIFECYCLE_PROTOCOL.md','pom.xml','package.json','package-lock.json',
  'scripts/freeze-junit-lifecycle.mjs','scripts/junit-libraries.json','scripts/agent.mjs','scripts/workbench.mjs',
  'scripts/check-junit-lifecycle.mjs','scripts/check-junit-interfaces.mjs','scripts/CacheIndex.java',
  'scripts/check-change-context.mjs','scripts/graph-study.mjs','JUNIT_GRAPH_PROTOCOL.md',
  'scripts/check-lifecycle-study.mjs','scripts/check-cache-resolution.mjs','web/app.js','web/business-junit.js',
  'web/index.html','web/workspace.css','web/style.css','web/junit-flow.css','scripts/check-junit-workbench.mjs']) visit(file);
const dir='src/main/java/edu/graduation/regression';
for (const file of readdirSync(join(root,dir)).sort().filter(s=>s.endsWith('.java'))) visit(dir+'/'+file);
const manifestPath = process.argv[2] === '--create' && process.argv[3] ? process.argv[3] : null;
if (process.argv[2] === '--create') {
  if (!manifestPath) throw new Error('Specify a new freeze manifest filename after --create');
  writeFileSync(join(root, manifestPath), JSON.stringify({ time: new Date().toISOString(), files }, null, 2) + '\n', { flag: 'wx' });
}
const snapshot = manifestPath && existsSync(join(root, manifestPath)) ? read(manifestPath) : JSON.stringify({ files });
if (manifestPath && existsSync(join(root, manifestPath))) assert.deepEqual(files, JSON.parse(snapshot).files);
export const freezeId = fingerprint(snapshot);
console.log('Current implementation', Object.keys(files).length, freezeId);
