import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

// This child receives only a trusted single-file Git snapshot in a private directory.
const file = resolve('handler.mjs');
const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
if (!process.send || hash !== process.argv[2]) throw Error('启动文件摘要不符');
const { default: handle } = await import(pathToFileURL(file));
if (typeof handle !== 'function') throw Error('入口需要默认导出 Node HTTP 请求处理函数');
const server = createServer(async (req, res) => {
  try {
    await handle(req, res);
  } catch {
    res.destroy();
  }
});
process.once('disconnect', () => process.exit(1));
server.listen(0, '127.0.0.1', () => process.send({ hash, port: server.address().port }));
