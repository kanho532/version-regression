import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { git, root, writeJson } from './runtime.mjs';
import { projects } from './analysis-service.mjs';
import { PlanStore } from './plans.mjs';
import { importDocuments, parseReport } from './surefire.mjs';

const method = z.string().max(500).regex(/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*#[A-Za-z_][A-Za-z0-9_]*$/);
const mapping = z.array(z.object({
  caseId: z.string(), revision: z.number().int().positive(), test: method
}).strict()).nonempty();

export function bindMethods(plan, selected, input) {
  const rows = mapping.parse(input);
  const unique = new Set(rows.map(row => row.test));
  const byCase = new Map(rows.map(row => [row.caseId, row]));
  if (unique.size !== rows.length || byCase.size !== rows.length || rows.length !== selected.length) {
    throw Error('每条入选用例必须唯一绑定一个方法');
  }
  return selected.map(({ caseId, revision }) => {
    const row = byCase.get(caseId);
    if (!row || row.revision !== revision) throw Error('用例或修订号不匹配 ' + caseId);
    if (plan.schedule && !plan.schedule.evidence.some(e => e.caseId === caseId && e.test === row.test)) {
      throw Error('测试方法与基线不符 ' + caseId);
    }
    return row;
  });
}

function runMethod(checkout, directory, row, index) {
  const reports = join(checkout, 'target', 'surefire-reports');
  if (existsSync(reports)) throw Error('存在未清理的 Surefire 报告');
  const args = ['-B', '-ntp', 'test', '-Dmaven.test.failure.ignore=true', '-Dtest=' + row.test];
  const windows = process.platform === 'win32';
  const build = spawnSync(windows ? 'cmd.exe' : 'mvn',
    windows ? ['/d', '/c', 'mvn.cmd ' + args.join(' ')] : args,
    { cwd: checkout, timeout: 180000, maxBuffer: 16777216, windowsHide: true, encoding: 'utf8' });
  const log = join(directory, index + '.log');
  writeFileSync(log, [build.stdout, build.stderr, build.error?.message].join('\n'));
  if (build.error || build.status !== 0) throw Error('Maven 构建失败，详见 ' + log);
  if (!existsSync(reports) || !lstatSync(reports).isDirectory()) throw Error('缺少 Surefire 报告');
  const files = readdirSync(reports).filter(name => /^TEST-.*\.xml$/.test(name));
  if (!files.length) throw Error('缺少 Surefire 报告，请核对方法名 ' + row.test);
  if (files.length !== 1) throw Error('应生成一份 Surefire XML');
  const file = join(reports, files[0]);
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 8388608) throw Error('无效或过大的测试报告');
  const bytes = readFileSync(file);
  const records = parseReport(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (records.length !== 1 || records[0].test !== row.test) throw Error('实际执行方法与绑定不符 ' + row.test);
  renameSync(reports, join(directory, index + '-reports'));
  return bytes;
}

export async function executeMaven(planId, input, sha) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('需要完整目标提交号');
  const store = new PlanStore();
  const plan = store.read(planId);
  const selected = store.execution(planId, sha);
  const rows = bindMethods(plan, selected, input);
  const project = (await projects()).find(p => p.id === plan.analysis.projectId);
  if (!project) throw Error('计划缺少已登记的本地项目');
  const repo = realpathSync(resolve(root, project.repo));
  if (git(repo, 'rev-parse', '--verify', sha + '^{commit}').trim() !== sha) throw Error('目标提交不匹配');
  const parent = join(root, '.local', 'maven-runs');
  mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, 'build-'));
  const checkout = join(directory, 'checkout');
  const executionId = randomUUID();
  const request = { planId, sha, executionId, rows };
  writeJson(join(directory, 'request.json'), request);
  try {
    git(directory, 'clone', '--quiet', '--no-hardlinks', '--no-checkout', '--', repo, checkout);
    git(checkout, 'checkout', '--quiet', '--detach', sha);
    const verify = () => {
      if (git(checkout, 'rev-parse', 'HEAD').trim() !== sha ||
          git(checkout, 'status', '--porcelain', '--untracked-files=no').trim()) {
        throw Error('检出版本或已跟踪文件发生变化');
      }
    };
    verify();
    if (!existsSync(join(checkout, 'pom.xml')) || existsSync(join(checkout, 'target'))) {
      throw Error('要求根目录存在 pom.xml 且未提交 target 目录');
    }
    const documents = rows.map((row, i) => {
      const bytes = runMethod(checkout, directory, row, i + 1);
      verify();
      return bytes;
    });
    const bindings = Object.fromEntries(rows.map(row => [row.caseId, row.test]));
    const result = importDocuments({ planId, sha, executionId, bindings, documents }, { store, localMaven: true });
    writeJson(join(directory, 'result.json'), result);
    return { ...result, directory };
  } catch (error) {
    writeJson(join(directory, 'error.json'), { message: error.message });
    throw Error(error.message + '　构建目录 ' + directory);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { positionals, values } = parseArgs({ allowPositionals: true, options: { execute: { type: 'string' } } });
    const [planId, file] = positionals;
    if (positionals.length !== 1 + Number(Boolean(values.execute))) throw Error('需要计划编号，执行时另需绑定文件与 --execute 完整目标提交号');
    const store = new PlanStore();
    const plan = store.read(planId);
    const sha = plan.analysis.targetSha;
    const rows = store.execution(planId, sha).map(({ caseId, revision }) => ({
      caseId, revision, test: plan.schedule?.evidence.find(e => e.caseId === caseId)?.test ?? ''
    }));
    if (!values.execute) {
      console.error('目标提交 ' + sha);
      console.log(JSON.stringify(rows, null, 2));
    } else {
      if (!/^[a-f0-9]{40}$/.test(values.execute)) throw Error('需要完整目标提交号');
      const input = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      const result = await executeMaven(planId, input, values.execute);
      console.log(JSON.stringify(result, null, 2));
      if (result.status !== 'PASS') process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
