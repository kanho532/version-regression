import { compileBusiness } from './business-junit-run.mjs';
import { freezeBusiness } from './business-junit-design.mjs';
import { businessStore, productionEntries } from './junit-lifecycle.mjs';
import { isDeepStrictEqual } from 'node:util';
import { missingImports } from './junit-missing-imports.mjs';

function factories(repo, { profile, code }, sides) {
  const { spec, versions } = profile;
  const lines = code.split('\n');
  const types = new Set();
  for (const side of sides.filter(s => !s.compiled)) {
    const diagnostics = side.attempts.at(-1).diagnostics;
    for (const match of diagnostics.matchAll(/GeneratedRegressionTest\.java:(\d+):\d+: compiler.err.(?:report.access|cant.apply.symbols?|cant.access|not.def.public.cant.access)/g)) {
      const type = / = new ([\w.]+)\(/.exec(lines[Number(match[1])-1]);
      if (type) types.add(type[1]);
    }
  }
  if (!types.size) return [];
  const [base,target] = versions.map(v => [spec.module ?? '', ...v.build.modules.map(m => m.module)]
    .flatMap(module => productionEntries(repo, v.sha, module, [...types]).factories));
  const fixes = [];
  function visit(obj) {
    if (!obj || typeof obj === 'string') return;
    if (types.has(obj.type) && !obj.factory) {
      const matches = list => list.filter(f => f.type === obj.type && f.arity === obj.create.length);
      const a = matches(base), b = matches(target);
      if (a.length === 1 && isDeepStrictEqual(a,b) && !fixes.includes(a[0])) fixes.push(a[0]);
    }
    obj.create.forEach(visit);
    obj.set.forEach(s => visit(s.value));
  }
  [spec.receiver, ...spec.args, ...spec.beans].forEach(visit);
  return fixes;
}

export function preflight(pair, snapshot) {
  const reports = businessStore('compilations');
  const initial = compileBusiness(pair.repo, snapshot);
  const { planId, cases, branches, code, codeHash, ...draft } = snapshot;
  const result = { originalPlan: planId, initial, compiled: initial.every(s => s.compiled), repaired: false };
  if (!result.compiled && !draft.reuse && !draft.repairOf) {
    const {matches,jars}=missingImports(pair.repo,draft.profile.versions,initial);
    if (matches.length) result.imports = matches;
    const adapters = draft.adapters ?? factories(pair.repo, snapshot, initial);
    if (adapters.length || jars.length) {
      const candidate = freezeBusiness({ ...draft, adapters, repairOf: planId,
        ...(jars.length && { recoveredJars:jars }) }, pair.inventories, !!draft.parentPlanId);
      if (!isDeepStrictEqual(candidate.cases, cases)) throw Error('修复不能改变断言、输入或方法');
      result.adapters = adapters;
      result.recoveredJars = jars;
      result.retry = compileBusiness(pair.repo, candidate);
      if (result.retry.every(s => s.compiled)) {
        const repaired = businessStore('plans').save(candidate);
        Object.assign(result, { compiled: true, repaired: true, repairedPlan: repaired.planId });
      }
    }
  }
  const { planId: compilationId } = reports.save(result);
  return { ...result, compilationId };
}
