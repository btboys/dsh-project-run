'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {setTimeout: wait} = require('node:timers/promises');
const {tempDir} = require('./helpers');
const {createApplication} = require('../application');

test('log history is bounded, scoped and exported with the original launch secrets', async t => {
  const root = await tempDir();
  const app = createApplication(await tempDir());
  t.after(() => app.dispose());
  const call = (op, fields) => app.dispatch(root, {op, id: 'demo', ...fields});
  const config = {id: 'demo', name: 'demo', command: process.execPath,
    args: ['-e', 'console.log(process.env.VALUE, process.argv[1])', '--', '--token=hidden']};
  await call('save', {config});
  assert.deepEqual((await call('log')).history, []);
  const ids = [];
  for (let i = 0; i < 6; i++) {
    await call('save', {config: {...config, env: {VALUE: `private-${i}`}}});
    ids.push((await call('start')).runId);
    for (let n = 0; n < 250 && (await call('log')).status === 'running'; n++) await wait(20);
    assert.equal((await call('log')).exitCode, 0);
  }
  const latest = await call('log');
  assert.deepEqual(latest.history.map(entry => entry.runId), ids.slice(1).reverse());
  assert.match(latest.text, /private-5/);
  const historyId = ids[1];
  const older = await call('log', {historyId, runId: latest.runId, cursor: latest.cursor});
  assert.equal(older.reset, true);
  assert.match(older.text, /private-1/);
  assert.deepEqual(Object.keys(older.history[0]).sort(), ['runId', 'startedAt', 'status']);
  const exported = await call('exportLog', {historyId});
  assert.deepEqual(Object.keys(exported), ['text']);
  assert.match(exported.text, /•/);
  assert.doesNotMatch(exported.text, /private|hidden/);
  await assert.rejects(call('exportLog'), /运行/);
  await assert.rejects(call('log', {historyId: ids[0]}), /运行/);
  await call('save', {config: {...config, id: 'other'}});
  await assert.rejects(call('exportLog', {id: 'other', historyId}), /运行/);
  await call('clearHistory');
  assert.deepEqual((await call('log')).history, latest.history.slice(0, 1));
  await assert.rejects(call('exportLog', {historyId}), /运行/);
  await call('remove');
  await call('save', {config});
  assert.deepEqual((await call('log')).history, []);
});
