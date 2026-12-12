import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PlanStore } from './plans.mjs';
import { schedule } from './baseline-order.mjs';
import { analyze, root } from './runtime.mjs';

const store = new PlanStore();
const [command, ...args] = process.argv.slice(2);
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));

function execute() {
  if (command === 'schedule' && [2, 3].includes(args.length)) return schedule(store, ...args);
  if (command === 'draft' && args.length >= 3 && args.length <= 5) {
    const [repo, base, target, catalogPath = join(root, 'fixtures', 'catalog.json'), depth = '3'] = args;
    const catalog = readJson(catalogPath);
    const analysis = analyze(repo, base, target, depth, catalogPath);
    if (JSON.stringify(catalog) !== JSON.stringify(readJson(catalogPath))) {
      throw new Error('Catalog changed during analysis');
    }
    return store.draft(analysis, catalog);
  }
  if (command === 'confirm' && [1, 2].includes(args.length)) {
    return store.confirm(args[0], args[1] ? readJson(args[1]) : undefined);
  }
  if (command === 'save' && args.length === 2) return store.saveReview(args[0], readJson(args[1]));
  if (command === 'show' && args.length === 1) return store.read(args[0]);
  throw new Error('Expected draft <repo> <base> <target> [catalog] [depth], save <draftId> <edits.json>, confirm <draftId> [edits.json] or show <planId>');
}

try {
  console.log(JSON.stringify(execute(), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
