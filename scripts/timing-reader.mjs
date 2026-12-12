import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { root } from './runtime.mjs';
import { compareTiming } from './timing.mjs';

const directory = join(root, '.local', 'fixtures');
const valid = /^order-[A-Za-z0-9]{6}$/;

async function readBatch(id) {
  if (!valid.test(id)) throw Error('无效计时批次');
  const folder = join(directory, id);
  const file = join(folder, 'timing.json');
  if (!(await lstat(folder)).isDirectory()) throw Error('无效计时目录');
  const stat = await lstat(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 256000) throw Error('无效计时记录');
  const data = JSON.parse(await readFile(file, 'utf8'));
  if (data.complete !== true || data.trials?.length !== 4) throw Error('计时实验未完成');
  return { data, time: stat.mtime };
}

export async function timingBatches() {
  let names;
  try {
    names = await readdir(directory);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const batches = [];
  for (const id of names.filter(name => valid.test(name))) {
    try {
      const { time } = await readBatch(id);
      batches.push({ id, kind: 'TIMING', time });
    } catch {
      // Most fixture directories have no completed timing experiment.
    }
  }
  return batches.sort((a, b) => b.time - a.time);
}

export async function measuredTiming(id) {
  try {
    const { data } = await readBatch(id);
    return { id, ...compareTiming(data) };
  } catch {
    throw Error('无法核验计时批次，请检查编号、四次运行记录和计划归档。');
  }
}
