import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './runtime.mjs';

export const deepseekModel = 'deepseek-flash';

export function deepseekConfig({ approved, env = process.env, directory = root }) {
  if (!approved) throw Error('使用 DeepSeek 需要 --allow-remote 授权');
  let token = env.DEEPSEEK_API_KEY?.trim();
  for (const folder of [directory, join(directory, '..')]) {
    if (token) break;
    try {
      const raw = readFileSync(join(folder, '.env'), 'utf8').trim();
      token = /^sk-[a-zA-Z0-9_-]+$/.test(raw) ? raw :
        raw.match(/^\s*(?:export\s+)?DEEPSEEK_API_KEY\s*=\s*["']?(sk-[a-zA-Z0-9_-]+)["']?\s*(?:#.*)?$/m)?.[1];
    } catch (err) {
      if (err.code !== 'ENOENT') throw Error('无法读取本地模型配置');
    }
  }
  if (!/^sk-[a-zA-Z0-9_-]+$/.test(token ?? '')) throw Error('未找到有效的 DeepSeek 配置');
  return { VR_PLAN_MODEL: deepseekModel, VR_PLAN_URL: 'https://api.deepseek.com/chat/completions',
    VR_PLAN_KEY: token };
}
