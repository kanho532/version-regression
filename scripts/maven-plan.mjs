import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { git, java, root, run, writeJson } from './runtime.mjs';
import { projects } from './analysis-service.mjs';
import { PlanStore } from './plans.mjs';
import { importDocuments, importIsolated, parseReport } from './surefire.mjs';

import { junitMethod as method } from './catalog.mjs';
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
  return selected.map(({ caseId, revision, junit }) => {
    const row = byCase.get(caseId);
    if (!row || row.revision !== revision) throw Error('用例或修订号不匹配 ' + caseId);
    if (junit && junit !== row.test) throw Error('测试方法与用例目录不符 ' + caseId);
    if (plan.schedule && !plan.schedule.evidence.some(e => e.caseId === caseId && e.test === row.test)) {
      throw Error('测试方法与基线不符 ' + caseId);
    }
    return row;
  });
}

function runMethod(checkout, directory, row, index, coverage) {
  const reports = join(checkout, 'target', 'surefire-reports');
  if (existsSync(reports)) throw Error('存在未清理的 Surefire 报告');
  const args = ['-B', '-ntp', 'test', '-Dmaven.test.failure.ignore=true', '-Dtest=' + row.test];
  if (coverage) args.push('-DargLine=-javaagent:regression-agent.jar=destfile=regression-' + index + '.exec');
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

function collectPair(checkout, directory, row, index, bytes) {
  const exec = join(checkout, 'regression-' + index + '.exec');
  if (!existsSync(exec) || !lstatSync(exec).isFile() || !lstatSync(exec).size) {
    throw Error('未生成 JaCoCo 数据，请检查 Surefire fork 和 argLine 配置');
  }
  const junit = join(directory, index + '-junit.xml');
  const jacoco = join(directory, index + '-jacoco.xml');
  writeFileSync(junit, bytes, { flag: 'wx' });
  run(java, ['-jar', join(root, '.local', 'tools', 'org.jacoco.cli-0.8.13-nodeps.jar'),
    'report', exec, '--classfiles', 'target/classes', '--xml', jacoco], { cwd: checkout });
  return { ...row, junit, jacoco };
}

export async function executeMaven(planId, input, sha, { baseline = false, coverage = false } = {}) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('需要完整目标提交号');
  const store = new PlanStore();
  const plan = store.read(planId);
  const selected = store.execution(planId, plan.analysis.targetSha);
  if (baseline ? sha !== plan.analysis.baseSha || sha === plan.analysis.targetSha : sha !== plan.analysis.targetSha) {
    throw Error('提交号与计划版本不符');
  }
  coverage ||= baseline;
  const rows = bindMethods(plan, selected, input);
  const project = (await projects()).find(p => p.id === plan.analysis.projectId);
  if (!project) throw Error('计划缺少已登记的本地项目');
  const repo = realpathSync(resolve(root, project.repo));
  if (git(repo, 'rev-parse', '--verify', sha + '^{commit}').trim() !== sha) throw Error('目标提交不匹配');
  const parent = join(root, '.local', 'maven-runs');
  mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, 'build-'));
  const tree = join(directory, 'checkout');
  const module = plan.analysis.module;
  if (module && !module.split('/').every(part => /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(part))) {
    throw Error('无效的计划模块目录');
  }
  const checkout = module ? join(tree, module) : tree;
  const executionId = randomUUID();
  const request = { planId, sha, executionId, rows, baseline, coverage, module };
  writeJson(join(directory, 'request.json'), request);
  try {
    git(directory, 'clone', '--quiet', '--no-hardlinks', '--no-checkout', '--', repo, tree);
    git(tree, 'checkout', '--quiet', '--detach', sha);
    const verify = () => {
      if (module && realpathSync(checkout) !== join(realpathSync(tree), module)) {
        throw Error('模块目录不能通过链接跳转');
      }
      if (git(tree, 'rev-parse', 'HEAD').trim() !== sha ||
          git(tree, 'status', '--porcelain', '--untracked-files=no').trim()) {
        throw Error('检出版本或已跟踪文件发生变化');
      }
    };
    verify();
    if (!existsSync(join(checkout, 'pom.xml')) || !lstatSync(join(checkout, 'pom.xml')).isFile() || existsSync(join(checkout, 'target'))) {
      throw Error('要求构建目录存在 pom.xml 且未提交 target 目录');
    }
    if (coverage) {
      await import('./setup-coverage.mjs');
      const agent = join(checkout, 'regression-agent.jar');
      if (existsSync(agent)) throw Error('JaCoCo 代理文件名冲突');
      copyFileSync(join(root, '.local', 'tools', 'org.jacoco.agent-0.8.13-runtime.jar'), agent);
    }
    const pairs = [];
    const documents = rows.map((row, i) => {
      if (coverage && existsSync(join(checkout, 'regression-' + (i + 1) + '.exec'))) {
        throw Error('存在旧的 JaCoCo 执行数据');
      }
      const bytes = runMethod(checkout, directory, row, i + 1, coverage);
      if (coverage) pairs.push(collectPair(checkout, directory, row, i + 1, bytes));
      verify();
      return bytes;
    });
    const manifest = { planId, sha, executionId, pairs };
    if (coverage) {
      const file = join(directory, baseline ? 'baseline.json' : 'manifest.json');
      writeJson(file, manifest);
      if (baseline) {
        const verdicts = documents.map(bytes => parseReport(bytes.toString('utf8'))[0].status);
        if (verdicts.some(status => !['PASS', 'FAIL'].includes(status))) throw Error('基线存在跳过或错误，无法用于排序');
        return { directory, file, status: verdicts.includes('FAIL') ? 'FAIL' : 'PASS', verdicts };
      }
    }
    const bindings = Object.fromEntries(rows.map(row => [row.caseId, row.test]));
    const options = { store, localMaven: true };
    const result = coverage ? importIsolated(manifest, options)
      : importDocuments({ planId, sha, executionId, bindings, documents }, options);
    writeJson(join(directory, 'result.json'), result);
    return { ...result, directory };
  } catch (error) {
    writeJson(join(directory, 'error.json'), { message: error.message });
    throw Error(error.message + '　构建目录 ' + directory);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { positionals, values } = parseArgs({ allowPositionals: true, options: {
      execute: { type: 'string' }, baseline: { type: 'string' }, coverage: { type: 'boolean' }
    } });
    const [planId, file] = positionals;
    const target = values.execute ?? values.baseline;
    if (values.execute !== undefined && values.baseline !== undefined) throw Error('请分别执行基线和目标版本');
    if (values.coverage && !values.execute) throw Error('--coverage 需要 --execute，基线自动采集覆盖率');
    if (!planId || positionals.length > 1 + Number(target !== undefined)) throw Error('需要计划编号，执行时可另附一个绑定文件');
    const store = new PlanStore();
    const plan = store.read(planId);
    const sha = plan.analysis.targetSha;
    const rows = store.execution(planId, sha).map(({ caseId, revision, junit }) => ({
      caseId, revision, test: junit ?? plan.schedule?.evidence.find(e => e.caseId === caseId)?.test ?? ''
    }));
    if (target === undefined) {
      console.error('基线提交 ' + plan.analysis.baseSha + '　目标提交 ' + sha);
      console.log(JSON.stringify(rows, null, 2));
    } else {
      if (!/^[a-f0-9]{40}$/.test(target)) throw Error('需要完整目标提交号');
      const missing = rows.filter(row => !row.test);
      if (file === undefined && missing.length) {
        throw Error('以下用例缺少方法绑定，请提供绑定文件 ' + missing.map(row => row.caseId).join('、'));
      }
      const input = file === undefined ? rows : JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      const result = await executeMaven(planId, input, target, { baseline: Boolean(values.baseline), coverage: values.coverage });
      console.log(JSON.stringify(result, null, 2));
      if (result.status !== 'PASS') process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
