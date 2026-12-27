import assert from 'node:assert/strict';

let passed = 0, failed = 0;
const failures = [];

export async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ok   ' + name);
  } catch (e) {
    failed++;
    failures.push({ name, e });
    console.log('  FAIL ' + name + '\n       ' + String((e && e.message) || e).split('\n').slice(0, 8).join('\n       '));
  }
}

export function summary(label) {
  console.log(`\n${label}: ${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
  return failed;
}

export function approx(actual, expected, eps, msg) {
  assert.ok(typeof actual === 'number' && isFinite(actual), `${msg || 'value'} expected a number, got ${actual}`);
  assert.ok(Math.abs(actual - expected) <= eps, `${msg || 'value'}: expected ${expected} ± ${eps}, got ${actual}`);
}
export function eq(actual, expected, msg) { assert.deepEqual(actual, expected, msg); }
export function ok(v, msg) { assert.ok(v, msg); }
export function close(actual, expected, msg) { approx(actual, expected, 1e-9, msg); }
export { assert };
