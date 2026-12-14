import { validatePlan } from './contract-planner.mjs';
import { matches } from './contract-profile.mjs';

// These are input probes only. They do not provide an oracle or evidence of execution.
function targets(rule) {
  const values = new Map();
  const add = (value, why) => {
    if (value == null || !matches(rule, value) || values.has(value)) return;
    if (typeof value === 'string' && !value.length) return;
    values.set(value, why);
  };
  add(rule.minimum, '下限');
  add(rule.maximum, '上限');
  if (rule.enum) {
    for (const value of rule.enum) add(value, '枚举');
  } else if (rule.type === 'boolean') {
    for (const value of [true, false]) add(value, '布尔');
  } else if (rule.type === 'integer' && rule.minimum != null && rule.maximum != null) {
    // Round nonnegative offsets with integer arithmetic, even across both safe integer extrema.
    const start = BigInt(rule.minimum);
    const span = BigInt(rule.maximum) - start;
    for (let i = 1n; i < 7n; i++) add(Number(start + (span * i + 3n) / 7n), '等距整数');
  }
  if (!rule.required) values.set(undefined, '省略可选参数');
  return values;
}

export function inputCoverage(profile, cases) {
  const gaps = [], unmeasured = [];
  let total = 0;
  for (const [operation, op] of profile.operations.entries()) {
    const selected = cases.filter(c => c.operation === operation);
    for (const rule of op.query) {
      const values = targets(rule);
      const parameter = rule.name;
      if (values.size === Number(!rule.required)) unmeasured.push({ operation, parameter });
      for (const [value, why] of values) {
        total++;
        if (selected.some(c => c.input[parameter] === value)) continue;
        gaps.push({ operation, parameter, why, ...(value === undefined ? { omit: true } : { value }) });
      }
    }
  }
  const capacity = profile.source === 'JAVA_SCALAR' ? 0 : 24 - cases.length;
  return { total, covered: total - gaps.length, gaps, unmeasured, available: Math.min(capacity, gaps.length) };
}

export function supplement(snapshot) {
  const { planId, profile } = snapshot;
  if (!planId || snapshot.reuse) throw Error('仅可补充已保存的非复用计划');
  const plan = validatePlan(profile, snapshot.plan);
  const { gaps, available } = inputCoverage(profile, plan.cases);
  if (!available) throw Error('没有可补充的取样点或计划已达到预算上限');
  // Give each operation one turn before allocating another probe to the same operation.
  const groups = profile.operations.map((_, i) => gaps.filter(g => g.operation === i));
  const ids = new Set(plan.cases.map(c => c.id));
  const added = [];
  let serial = 0;
  while (added.length < available) {
    for (const queue of groups) {
      if (!queue.length || added.length === available) continue;
      const { operation, parameter, why, omit, value } = queue.shift();
      const first = plan.cases.find(c => c.operation === operation);
      const input = { ...first.input };
      if (omit) delete input[parameter];
      else input[parameter] = value;
      let id;
      do { id = 'TC-AUTO-' + ++serial; } while (ids.has(id));
      ids.add(id);
      added.push({ id, operation, input, title: '补测 ' + parameter + ' ' + (omit ? '缺省' : JSON.stringify(value)),
        priority: 'P1', kind: ['下限', '上限'].includes(why) ? 'boundary' : 'normal',
        risk: why + '未取样，沿用 ' + first.id + ' 的其他参数，请核对组合是否符合业务前提' });
    }
  }
  const next = validatePlan(profile, { ...plan, cases: [...plan.cases, ...added] });
  return { version: 1, source: 'SUPPLEMENT', parentPlanId: planId,
    reason: '本地规则补充 ' + added.length + ' 个输入，保留原计划全部用例', profile, plan: next };
}
