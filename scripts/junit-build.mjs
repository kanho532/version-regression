import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { SaxesParser } from 'saxes';
import { git, root, run } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';

// Read committed POMs without running plugins, repositories or systemPath.
function parse(xml) {
  if (xml.length > 1048576) throw Error('POM 超出限制');
  const stack = [{ nodes: [] }];
  const parser = new SaxesParser();
  parser.on('doctype', () => { throw Error('POM 不允许 DTD'); });
  parser.on('opentag', ({ name }) => {
    if (stack.length > 64) throw Error('POM 层数超限');
    const node = { name: name.split(':').pop(), value: '', nodes: [] };
    stack.at(-1).nodes.push(node);
    stack.push(node);
  });
  parser.on('closetag', () => stack.pop());
  for (const event of ['text','cdata']) parser.on(event, s => { if (stack.length > 1) stack.at(-1).value += s; });
  parser.write(xml).close();
  return stack[0].nodes[0];
}
const child = (node, key) => node?.nodes.find(n => n.name === key);
const text = (node, key) => child(node,key)?.value.trim() ?? '';
const deps = node => child(node,'dependencies')?.nodes.filter(n => n.name === 'dependency') ?? [];
const valid = part => /^[A-Za-z0-9_][\w-]*(?:\.[\w-]+)*$/.test(part);
function cached(gav, ext) {
  const parts = gav.split(':');
  if (parts.length !== 3 || !parts.every(valid)) throw Error('依赖坐标无效');
  const [g,a,v] = parts;
  for (const base of [join(root,'.local/m2'), join(homedir(),'.m2/repository')]) {
    const file = join(base, ...g.split('.'), a, v, a + '-' + v + '.' + ext);
    if (existsSync(file) && statSync(file).size < 67108864) return file;
  }
}
export function classpath(build) {
  return build.jars.map(({ gav, sha256 }) => {
    const file = cached(gav,'jar');
    if (!file || fingerprint(readFileSync(file)) !== sha256) throw Error('Maven 依赖已变化 ' + gav);
    return file;
  });
}
function effective(pom, parent) {
  const props = new Map(parent?.props);
  for (const n of child(pom,'properties')?.nodes ?? []) props.set(n.name,n.value.trim());
  const expand = str => {
    for (let i = 0; i < 6 && str.includes('$' + '{'); i++) {
      if (str.length > 256) return '';
      str = str.replace(/\$\{([\w.-]+)\}/g, (all,key) => props.get(key)?.slice(0,256) ?? all);
    }
    return str;
  };
  const group = expand(text(pom,'groupId') || text(child(pom,'parent'),'groupId'));
  const version = expand(text(pom,'version') || text(child(pom,'parent'),'version'));
  const ga = group + ':' + text(pom,'artifactId');
  props.set('project.version',version).set('project.groupId',group).set('pom.version',version);
  const management = new Map(parent?.management);
  const key = n => expand(text(n,'groupId') + ':' + text(n,'artifactId'));
  for (const node of deps(child(pom,'dependencyManagement'))) management.set(key(node), expand(text(node,'version')));
  const dependencies = new Map(parent?.dependencies);
  for (const node of deps(pom)) {
    if (!['','compile','runtime','provided'].includes(text(node,'scope')) ||
        !['','jar'].includes(text(node,'type')) || child(node,'classifier')) continue;
    const id = key(node);
    dependencies.set(id, { version: expand(text(node,'version') || management.get(id) || ''),
      localOnly: text(node,'optional') === 'true' || text(node,'scope') === 'provided' });
  }
  return { ga, version, props, management, dependencies };
}

export function resolveBuild(repo, sha, module) {
  const cmd = (...args) => git(repo,'--no-replace-objects',...args);
  const jars = [], modules = [], warnings = [], result = { modules, jars, warnings };
  const poms = new Map(), reactor = new Map();
  const paths = run('git',['-C',repo,'--no-replace-objects','ls-tree','-r','--name-only',sha],{ maxBuffer: 16777216 })
    .split('\n').filter(p => /^(?:[\w-]+\/)*pom\.xml$/.test(p)).sort((a,b) => a.length-b.length);
  if (paths.length > 80) warnings.push('仅扫描前 80 个模块');
  for (const path of paths.slice(0,80)) {
    try {
      const pom = parse(cmd('cat-file','blob',sha + ':' + path));
      const dir = path.split('/').slice(0,-1).join('/');
      const parent = poms.get(dir.split('/').slice(0,-1).join('/'));
      const node = child(pom,'parent');
      const m = effective(pom, parent && parent.ga === text(node,'groupId') + ':' + text(node,'artifactId') ? parent : null);
      poms.set(dir, m);
      reactor.set(m.ga, reactor.has(m.ga) ? null : { ...m, dir });
    } catch { warnings.push('未解析 ' + path); }
  }
  const start = poms.get(module);
  if (!start) return result;
  const queue = [start], seen = new Set([start.ga]);
  while (queue.length && seen.size < 100) {
    const current = queue.shift();
    for (const [ga,{ version, localOnly }] of current.dependencies) {
      if (seen.has(ga) || (current !== start && localOnly)) continue;
      if (seen.size >= 100) { warnings.push('依赖数量超限'); break; }
      seen.add(ga);
      const sibling = reactor.get(ga);
      if (sibling && (!version || version === sibling.version)) {
        const path = (sibling.dir ? sibling.dir + '/' : '') + 'src/main/java';
        const match = /^040000 tree ([0-9a-f]{40})\t/.exec(cmd('ls-tree',sha,'--',path));
        if (match) modules.push({ module: sibling.dir, tree: match[1] });
        else warnings.push('缺少源码 ' + ga);
        queue.push(sibling);
        continue;
      }
      if (/^(org\.springframework(?:\.boot|\.data)?|org\.junit(?:\.[\w.]+)?|org\.mockito|org\.jacoco):/.test(ga)) continue;
      const gav = ga + ':' + version;
      if (!version || !gav.split(':').every(valid)) { warnings.push('未解析版本 ' + ga); continue; }
      const file = cached(gav,'jar');
      if (!file) { warnings.push('本地缺少 ' + gav); continue; }
      jars.push({ gav, sha256: fingerprint(readFileSync(file)) });
      const pom = cached(gav,'pom');
      if (pom) {
        try { queue.push(effective(parse(readFileSync(pom,'utf8')))); }
        catch { warnings.push('传递依赖未解析 ' + gav); }
      }
    }
  }
  return result;
}
