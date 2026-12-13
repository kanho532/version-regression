import { createHash } from 'node:crypto';
import { SaxesParser } from 'saxes';
import assert from 'node:assert/strict';

// JUnit Console writes the execution identity in the testcase's system-out.
export function jupiterEvidence(xml, suite) {
  const parser = new SaxesParser();
  const stack = [];
  const ids = new Set();
  const failedIds = [];
  let header, current;
  parser.on('doctype', () => { throw Error('Unexpected DOCTYPE'); });
  parser.on('opentag', ({ name, attributes }) => {
    stack.push(name);
    if (stack.length === 1) {
      assert.equal(name, 'testsuite');
      header = attributes;
    }
    if (name === 'testcase') {
      assert.equal(stack.length, 2);
      current = { output: '', failed: false };
    }
    if (current && stack.length === 3) {
      assert.notEqual(name, 'skipped');
      if (name === 'failure' || name === 'error') {
        assert.ok(!current.failed);
        current.failed = true;
      }
      if (name === 'system-out') current.output += '\n';
    }
  });
  const text = value => {
    if (current && stack.length === 3 && stack.at(-1) === 'system-out') current.output += value;
  };
  parser.on('text', text);
  parser.on('cdata', text);
  parser.on('closetag', () => {
    if (stack.pop() !== 'testcase') return;
    const matches = [...current.output.matchAll(/^unique-id: (.+)$/gm)];
    assert.equal(matches.length, 1);
    const id = matches[0][1].trim();
    assert.ok(id.startsWith('[engine:junit-jupiter]/[class:' + suite + ']/'));
    assert.ok(!ids.has(id));
    ids.add(id);
    if (current.failed) failedIds.push(id);
    current = undefined;
  });
  parser.write(xml).close();
  assert.ok(ids.size > 0);
  assert.equal(Number(header.tests), ids.size);
  assert.equal(Number(header.skipped), 0);
  assert.equal(Number(header.failures) + Number(header.errors), failedIds.length);
  return { started: ids.size, failed: failedIds.length, failedIds: failedIds.sort(),
    testSetHash: createHash('sha256').update(JSON.stringify([...ids].sort())).digest('hex') };
}
