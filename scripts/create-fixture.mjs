import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fixtureSources, git, root } from './runtime.mjs';

export function createFixture() {
  const fixtureRoot = join(root, '.local', 'fixtures');
  mkdirSync(fixtureRoot, { recursive: true });
  const repo = mkdtempSync(join(fixtureRoot, 'order-'));
  const packagePath = join('src', 'main', 'java', 'demo', 'order');
  const code = join(repo, packagePath);
  const source = join(fixtureSources, packagePath);
  const testPath = join('src', 'test', 'java', 'demo', 'order');
  mkdirSync(join(repo, testPath), { recursive: true });
  for (const file of ['pom.xml', join(testPath, 'CheckoutTest.java')]) {
    writeFileSync(join(repo, file), readFileSync(join(fixtureSources, file)), { flag: 'wx' });
  }
  mkdirSync(code, { recursive: true });
  for (const file of readdirSync(source)) {
    const content = readFileSync(join(source, file), 'utf8').replace(/\r\n/g, '\n');
    writeFileSync(join(code, file), content, { flag: 'wx' });
  }
  git(repo, 'init', '--initial-branch=main');
  git(repo, 'config', 'core.autocrlf', 'false');
  git(repo, 'config', 'user.name', 'Regression Fixture');
  git(repo, 'config', 'user.email', 'fixture@example.invalid');

  function commit(tag, title) {
    git(repo, 'add', '--all');
    git(repo, '-c', 'commit.gpgSign=false', 'commit', '-m', title);
    git(repo, '-c', 'tag.gpgSign=false', 'tag', tag);
  }

  const rule = join(code, 'DiscountPolicy.java');
  const good = readFileSync(rule, 'utf8');
  commit('baseline', 'Apply discount and round after summing');
  writeFileSync(rule, good.replace(
    'unitPrice.multiply(BigDecimal.valueOf(quantity))\n                .multiply(new BigDecimal("0.90")).setScale(2, RoundingMode.HALF_UP)',
    'unitPrice.multiply(new BigDecimal("0.90")).setScale(2, RoundingMode.HALF_UP)\n                .multiply(BigDecimal.valueOf(quantity))',
  ));
  commit('defect', 'Introduce per-item rounding regression');
  writeFileSync(rule, good.replace('final class DiscountPolicy {',
    'final class DiscountPolicy {\n    private static final BigDecimal RATE = new BigDecimal("0.90");')
    .replace('.multiply(new BigDecimal("0.90"))', '.multiply(RATE)'));
  commit('fixed', 'Restore order-level rounding');
  const replacement = readFileSync(rule, 'utf8').replace('class DiscountPolicy', 'class OrderDiscount');
  const replacementPath = join(code, 'OrderDiscount.java');
  renameSync(rule, replacementPath);
  writeFileSync(replacementPath, replacement);
  const service = join(code, 'CheckoutService.java');
  writeFileSync(service, readFileSync(service, 'utf8').replaceAll('DiscountPolicy', 'OrderDiscount'));
  commit('replacement', 'Replace the old class with OrderDiscount');
  return repo;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(createFixture());
}
