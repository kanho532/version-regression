import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createFixture } from './create-fixture.mjs';
import { analyze, git } from './runtime.mjs';

const repo = createFixture();
const source = join(repo, 'src/main/java/demo/order');
function commit(message) {
  git(repo, 'add', '--all');
  git(repo, '-c', 'commit.gpgSign=false', 'commit', '-m', message);
}
writeFileSync(join(source, 'StockView.java'), `package demo.order;
import java.util.function.IntSupplier;
class StockView {
    IntSupplier count() {
        var service = new InventoryService();
        return service::stock;
    }
}`);
commit('Reference stock method');
writeFileSync(join(source, 'InventoryService.java'),
  'package demo.order; final class InventoryService { int stock() { return 10; } }');
commit('Change stock');
const report = analyze(repo, 'HEAD~1', 'HEAD');
assert.deepEqual(report.diagnostics, { base: [], target: [], outsideJavaScope: [] });
for (const side of ['BASE', 'TARGET']) {
  assert.ok(report.impacts.some(i => i.side === side && i.affectedType === 'demo.order.StockView'
    && i.path.some(edge => edge.kind === 'METHOD_REFERENCE')));
}
console.log('Verified platform module resolution and bound method references.');
