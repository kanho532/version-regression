import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { root, run, java } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';

const coordinate = /^[A-Za-z0-9_][\w-]*(?:\.[\w-]+)*$/;
export function providers(imports) {
  if (!imports.length || imports.length > 64) return [];
  const text = run(java, [join(root,'scripts/CacheIndex.java')], {
    input:imports.join('\n'),stdio:'pipe',timeout:30000,maxBuffer:1048576
  });
  const index = new Map(imports.map(i=>[i,new Set()]));
  for (const line of text.trim().split(/\r?\n/)) {
    const [name,gav]=line.split(' ');
    if (gav) index.get(name)?.add(gav);
  }
  return [...index].map(([name,values])=>({name,candidates:[...values].sort()}));
}

function imported(repo, tree, packages) {
  let lines;
  try {
    lines=run('git',['-C',repo,'--no-replace-objects','grep','--no-textconv','--no-color','-h','-E',
      '(^|;)[[:space:]]*import[[:space:]]+',tree,'--','*.java'],{stdio:'pipe',maxBuffer:4194304});
  } catch (e) {
    if (e.status===1) return [];
    throw e;
  }
  const names=[];
  for (const m of lines.matchAll(/(?:^|(?<=;))\s*import\s+([a-zA-Z_][\w.]*)\.(\w+)\s*;/gm)) {
    if (packages.has(m[1])) names.push(m[1]+'.'+m[2]);
  }
  return names;
}

// Only after a real missing-package diagnostic. Never download an artifact or
// guess between versions. A new immutable plan pins the exact proposed jars.
export function missingImports(repo, versions, sides) {
  const names=new Set();
  for (const [i,side] of sides.entries()) {
    const message=side.attempts.at(-1).diagnostics ?? '';
    const packages=new Set([...message.matchAll(/compiler\.err\.doesnt\.exist: ([\w.]+)/g)].map(m=>m[1]));
    if (!packages.size) continue;
    for (const source of [versions[i], ...versions[i].build.modules])
      for (const name of imported(repo,source.tree,packages)) names.add(name);
  }
  const matches=providers([...names].sort());
  const candidates=new Set(matches.filter(m=>m.candidates.length===1).map(m=>m.candidates[0]));
  const jars=[];
  for (const gav of candidates) {
    const parts=gav.split(':');
    if (parts.length!==3 || !parts.every(p=>coordinate.test(p))) continue;
    const [g,a,v]=parts;
    if (versions.some(ver=>ver.build.jars.some(j=>j.gav.startsWith(g+':'+a+':')))) continue;
    const file=join(root,'.local/m2',...g.split('.'),a,v,a+'-'+v+'.jar');
    jars.push({gav,sha256:fingerprint(readFileSync(file))});
  }
  return {matches,jars};
}
