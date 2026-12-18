import { exactExpectations } from './exact-rule.mjs';
import { inputCoverage } from './input-coverage.mjs';
import { matches } from './contract-profile.mjs';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { validatePlan } from './contract-planner.mjs';

const pointer = name => name.replaceAll('~', '~0').replaceAll('/', '~1');

export function boundaryCoverage(profile, cases) {
  const boundaries = [];
  for (const [operation, op] of profile.operations.entries()) {
    for (const rule of op.query) {
      for (const value of new Set([rule.minimum, rule.maximum])) {
        if (value == null || !matches(rule, value)) continue;
        const caseIds = cases.filter(item => item.operation === operation && item.input[rule.name] === value)
          .map(item => item.id);
        boundaries.push({ operation, parameter: rule.name, value, caseIds });
      }
    }
  }
  const covered = boundaries.filter(b => b.caseIds.length).length;
  return { total: boundaries.length, covered, ratio: boundaries.length ? covered / boundaries.length : null,
    boundaries };
}

export function reviewContract(snapshot, profile) {
  if (snapshot.version !== 1 || !isDeepStrictEqual(snapshot.profile, profile))
    throw Error('项目提交或契约已变化，请重新生成计划');
  const pair = profile.source === 'HTTP_PAIR';
  const plan = validatePlan(profile, snapshot.plan);
  const cases = plan.cases.map(item => {
    const op = profile.operations[item.operation];
    const query = new URLSearchParams();
    for (const { name } of op.query) {
      if (Object.hasOwn(item.input, name)) query.set(name, String(item.input[name]));
    }
    const resource = op.path + (query.size ? '?' + query : '');
    const reference = op.evidence?.ruleId ?? '#/paths/' + pointer(op.path) + '/get';
    return {
      ...item,
      requirement: { ...op.evidence, file: op.evidence?.file ?? profile.file, sha: profile.sha, contractHash: profile.contractHash, reference,
        ...(pair && { versions: profile.versions }) },
      preconditions: ['仅在获准的本机测试实例执行', '已确认请求只读且无需登录', '查询所需数据已准备'],
      steps: [{ method: 'GET', resource, accept: 'application/json' }],
      oracle: { source: op.evidence?.ruleId ?? reference + '/responses/200/content/application~1json/schema',
        ...op.expect, ...exactExpectations(op, item.input), type: 'object', mediaType: 'application/json' },
      cleanup: pair ? { policy: 'FRESH_PROCESS', instruction: '每次观察后终止子进程，最后删除两端临时文件。仅适用无外部状态的只读服务。' }
        : { policy: 'READ_ONLY', instruction: '不创建测试数据。若接口可能写入或需清理，拒绝按本计划执行。' }
    };
  });
  if (snapshot.manifest && !isDeepStrictEqual(cases, snapshot.manifest))
    throw Error('审核清单已变化，请重新生成计划');
  return { version: 1, manifestFrozen: !!snapshot.manifest, planId: snapshot.planId, parentPlanId: snapshot.parentPlanId,
    source: snapshot.source === 'REUSED' ? 'REUSED' : snapshot.source === 'SUPPLEMENT' ? 'SUPPLEMENT' : snapshot.parentPlanId ? 'REVISION' : snapshot.model ? 'MODEL' : 'CANDIDATE', reason: snapshot.reason,
    traceId: snapshot.traceId, attempts: snapshot.attempts, promptHash: snapshot.promptHash,
    objective: plan.objective, model: snapshot.model, usage: snapshot.usage, cases,
    coverage: { inputSampling: inputCoverage(profile, cases), numericBounds: boundaryCoverage(profile, cases), operations: profile.operations.length, cases: cases.length, skipped: profile.skipped ?? [] },
    limitations: [profile.operations.every(o => o.exact?.length) ? '仅按契约和绑定的独立规则检查'
      : '未绑定精确规则的入口只检查响应契约，不能确认业务数值正确',
      pair ? '仅比较两个单文件入口，运行时单独校验文件摘要' : '部署版本尚未核实'] };
}

export function freezeContract(draft) {
  const { cases } = reviewContract(draft, draft.profile);
  return { ...draft, manifest: cases };
}

export function reviseContract(snapshot, profile, input) {
  reviewContract(snapshot, profile);
  const { reason, plan } = z.object({
    reason: z.string().trim().min(1).max(300), plan: z.unknown()
  }).strict().parse(input);
  const next = validatePlan(profile, plan);
  if (isDeepStrictEqual(next, snapshot.plan)) throw Error('计划内容没有变化');
  return { version: 1, model: snapshot.model, parentPlanId: snapshot.planId, reason,
    profile, plan: next };
}
