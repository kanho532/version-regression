import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './runtime.mjs';

const tools = join(root, '.local', 'tools');
mkdirSync(tools, { recursive: true });
for (const [artifact, expected] of [
  ['org.jacoco.agent-0.8.13-runtime.jar', '47e700ccb0fdb9e27c5241353f8161938f4e53c3561dd35e063c5fe88dc3349b'],
  ['org.jacoco.cli-0.8.13-nodeps.jar', '8f748683833d4dc4d72cea5d6b43f49344687b831e0582c97bcb9b984e3de0a3']
]) {
  const file = join(tools, artifact);
  let bytes;
  if (existsSync(file)) bytes = readFileSync(file);
  else {
    const url = 'https://repo.maven.apache.org/maven2/org/jacoco/' + artifact.split('-')[0] + '/0.8.13/' + artifact;
    const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw Error('Download failed: ' + response.status);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (createHash('sha256').update(bytes).digest('hex') !== expected) throw Error('Checksum mismatch: ' + artifact);
  if (!existsSync(file)) writeFileSync(file, bytes, { flag: 'wx' });
  console.error('Verified', artifact);
}
