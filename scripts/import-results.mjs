import { readFileSync } from 'node:fs';
import { importReports } from './surefire.mjs';

try {
  const [planId, sha, executionId, mappingFile, ...files] = process.argv.slice(2);
  if (!mappingFile) throw new Error('Expected <planId> <sha> <executionId> <bindings.json> <xml...>');
  const bindings = JSON.parse(readFileSync(mappingFile, 'utf8'));
  console.log(JSON.stringify(importReports({ planId, sha, executionId, bindings, files }), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
