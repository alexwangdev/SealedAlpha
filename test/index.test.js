import { test } from 'node:test';
import assert from 'node:assert/strict';

// Regression: under "type": "module", `import Resolver from '@forge/resolver'` yields the CommonJS
// exports object, and `new Resolver()` threw "is not a constructor" in the deployed app.
test('resolver module loads and exports a handler', async () => {
  const mod = await import('../src/index.js');
  assert.equal(typeof mod.handler, 'function');
});

test('register module loads and exports a handler', async () => {
  const mod = await import('../src/register.js');
  assert.equal(typeof mod.handler, 'function');
});

test('validator module loads and exports validate', async () => {
  const mod = await import('../src/validator.js');
  assert.equal(typeof mod.validate, 'function');
});

test('rovo/MCP action module loads and exports every manifest handler', async () => {
  const mod = await import('../src/rovo.js');
  for (const name of ['getVerdict', 'checkStrategyReady', 'logTrial', 'logTrials']) assert.equal(typeof mod[name], 'function', name);
});

test('admin module loads and exports a handler', async () => {
  const mod = await import('../src/admin.js');
  assert.equal(typeof mod.handler, 'function');
});
