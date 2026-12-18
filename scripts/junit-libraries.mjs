import { basename, join } from 'node:path';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { root } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';

const lock = readFileSync(join(root, 'scripts/junit-libraries.json'), 'utf8').replaceAll('\r\n', '\n');
export const libraryHash = fingerprint(lock);
const entries = JSON.parse(lock).map(({ path, sha256 }) => {
  const name = basename(path);
  const kind = path.startsWith('org/jacoco/') ? (name.includes('agent') ? 'agent' : 'cli')
    : path.startsWith('org/junit/') ? 'junit' : 'dependency';
  return { path, sha256, kind, file: join(root, '.local/tools', kind === 'dependency' ? 'junit-spring' : '', name) };
});
export function libraries() {
  const files = { dependency: [] };
  for (const { file, sha256, kind } of entries) {
    if (!existsSync(file) || fingerprint(readFileSync(file)) !== sha256)
      throw Error('缺少或损坏的依赖 ' + basename(file) + '，请执行 npm run junit:setup');
    if (kind === 'dependency') files.dependency.push(file);
    else files[kind] = file;
  }
  return files;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync(join(root, '.local/tools/junit-spring'), { recursive: true });
  for (const { file, path, sha256 } of entries) {
    if (existsSync(file)) continue;
    const res = await fetch('https://repo.maven.apache.org/maven2/' + path, { redirect: 'error', signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw Error('下载失败 ' + path + ' HTTP ' + res.status);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (fingerprint(bytes) !== sha256) throw Error('依赖摘要不匹配 ' + path);
    writeFileSync(file, bytes, { flag: 'wx' });
  }
  libraries();
  console.log('Verified', entries.length, 'JARs', libraryHash);
}
