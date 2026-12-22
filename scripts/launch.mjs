import { spawn } from 'node:child_process';
import { listenWorkbench } from './present.mjs';

const args = new Set(process.argv.slice(2));
const reportsOnly = args.has('--reports');
const noBrowser = args.has('--no-browser');
const port = Number(process.env.PORT || 4173);

const server = await listenWorkbench(port, reportsOnly);
const base = 'http://127.0.0.1:' + server.address().port;
console.log('工作台地址: ' + base + '/');
if (!reportsOnly) {
  console.log('AI 审查专页: ' + base + '/ai-review');
  console.log('API 日志页: ' + base + '/api-log');
}
console.log('按 Ctrl+C 停止服务。');

if (!noBrowser && process.platform === 'win32') {
  spawn('cmd', ['/c', 'start', '', base + '/'], { detached: true, stdio: 'ignore' }).unref();
}
