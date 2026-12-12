import { history } from './history.mjs';

const [planId, sha] = process.argv.slice(2);
const archive = history({ planId: planId === '-' ? undefined : planId, sha });
console.log(JSON.stringify(archive, null, 2));
if (archive.warnings.length) process.exitCode = 1;
