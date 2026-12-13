import { createHash } from 'node:crypto';
import { generate } from './contract-planner.mjs';
import { deepseekConfig } from './deepseek-plan.mjs';
import { recognizePlan } from './contract-planner.mjs';

export const protocol = 'scalar-holdout-1';
export const budget = 8;
export const subjects = {
  numbers: {
    url: 'https://github.com/apache/commons-numbers', tag: 'rel/commons-numbers-1.2',
    sha: '77f715769e4039acb4babd9add80b78a06ca7279',
    sourceRoot: 'commons-numbers-combinatorics/src/main/java/',
    type: 'org.apache.commons.numbers.combinatorics.Factorial', method: 'value',
    argument: 'int', returns: 'long', concept: 'factorial', min: 0, max: 20,
    requirement: 'N-1 非负整数的阶乘，零的阶乘为 1',
    faults: [
      ['N1', 'if (n < 0 ||', 'if (n <= 0 ||'],
      ['N2', 'n > 20) {', 'n >= 20) {'],
      ['N3', 'return FACTORIALS[n];', 'return (int) FACTORIALS[n];']
    ]
  },
  calendar: {
    url: 'https://github.com/ThreeTen/threetenbp', tag: 'v1.6.8',
    sha: '87e0c99b68de00239febbceb351be03921a098d1',
    sourceRoot: 'src/main/java/', type: 'org.threeten.bp.Year', method: 'isLeap',
    argument: 'long', returns: 'boolean', concept: 'gregorianLeapYear', min: 1583, max: 2400,
    requirement: 'C-1 按公历判定闰年',
    faults: [
      ['C1', '((year % 100) != 0 || (year % 400) == 0)', 'true'],
      ['C2', '((year % 100) != 0 || (year % 400) == 0)', '((year % 100) != 0)'],
      ['C3', '((year & 3) == 0)', '((year & 1) == 0)']
    ]
  }
};

export function oracle(subject, value) {
  if (!Number.isInteger(value) || value < subject.min || value > subject.max) throw Error('输入超出实验范围');
  if (subject.concept === 'gregorianLeapYear') return String(new Date(Date.UTC(value, 1, 29)).getUTCDate() === 29);
  if (subject.concept !== 'factorial') throw Error('未知规则');
  let result = 1n;
  for (let k = 2n; k <= BigInt(value); k++) result *= k;
  return result.toString();
}

export function profile(subject) {
  return { source: 'JAVA_SCALAR', operations: [{ path: '/' + subject.concept,
    query: [{ name: 'value', type: 'integer', required: true, minimum: subject.min, maximum: subject.max }],
    expect: { required: ['result'] } }] };
}

export function uniform(subject) {
  const { min, max } = subject;
  return Array.from({ length: budget }, (_, i) => min + Math.round(i * (max - min) / (budget - 1)));
}

export function checkedInputs(subject, plan) {
  const validated = recognizePlan(profile(subject), JSON.stringify(plan)).plan;
  return validated.cases.map(c => c.input.value);
}

export function manifest(subject, plan) {
  const inputs = checkedInputs(subject, plan);
  return plan.cases.map((item, index) => ({
    id: item.id, priority: item.priority, risk: item.risk, title: item.title,
    requirement: subject.requirement, precondition: '固定提交，独立类目录和新 JVM',
    step: { type: subject.type, method: subject.method, input: inputs[index] },
    expected: oracle(subject, inputs[index]), cleanup: '退出 JVM，删除临时编译目录'
  }));
}

export async function design(subject, allowRemote) {
  const env = deepseekConfig({ approved: allowRemote });
  const start = Date.now();
  const result = await generate(profile(subject), { env, allowRemote });
  const { model, promptHash, attempts, usage, plan } = result;
  return { protocol, sha: subject.sha, model, promptHash, attempts, usage, generationMs: Date.now() - start,
    plan, manifest: manifest(subject, plan) };
}

export function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
