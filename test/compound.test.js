'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {setTimeout: delay} = require('node:timers/promises');
const {createCompounds} = require('../compound');

const group = {id: 'full', members: [
  {id: 'web', dependsOn: ['api']}, {id: 'api', dependsOn: ['db']},
  {id: 'db', dependsOn: []}, {id: 'cache', dependsOn: []}
]};

function fixture(t) {
  const runs = {}, starts = [], stops = [];
  const runner = {
    async list() { return {runs}; },
    async startIfIdle(root, id) {
      if (runs[id]) return {started: false, run: runs[id]};
      starts.push(id);
      const run = runs[id] = {status: 'running', runId: String(starts.length)};
      return {started: true, run};
    },
    async stopOwned(root, id, runId) {
      if (runs[id]?.runId !== runId) return null;
      delete runs[id];
      stops.push(id);
      return {runId, status: 'stopped'};
    }
  };
  const manager = createCompounds(runner);
  t.after(() => manager.dispose());
  const current = () => manager.list('root', runs).full;
  async function wait(status) {
    for (let i = 0; i < 200 && current()?.status !== status; i++) await delay(10);
    assert.equal(current()?.status, status);
    return current().members;
  }
  return {runs, starts, stops, runner, manager, current, wait};
}

test('parallel roots, readiness gating and reverse shutdown preserve independent and replaced runs', async t => {
  const {runs, manager, starts, stops, current, wait} = fixture(t);
  runs.db = {runId: 'existing', status: 'running', readiness: 'starting'};
  await manager.start('root', group);
  await assert.rejects(manager.start('root', group), /停止/);
  assert.deepEqual(starts, ['cache']);
  assert.equal(current().members.api.status, 'waiting');
  runs.db.readiness = 'ready';
  const members = await wait('running');
  assert.equal(members.db.owned, false);
  assert.deepEqual(starts, ['cache', 'api', 'web']);
  runs.cache = {runId: 'new', status: 'running'};
  assert.equal(current().status, 'failed');
  await manager.stop('root', group);
  await wait('stopped');
  assert.deepEqual(stops, ['web', 'api']);
  assert.deepEqual(Object.keys(runs), ['db', 'cache']);
  manager.forget('root', group.id);
  assert.equal(current(), undefined);
});

test('failure blocks only descendants and restart retries with fresh ownership', async t => {
  const {manager, runner, starts, stops, wait} = fixture(t);
  const launch = runner.startIfIdle;
  runner.startIfIdle = async (root, id) => {
    if (id === 'db') throw new Error('port busy');
    return launch(root, id);
  };
  await manager.start('root', group);
  const members = await wait('failed');
  assert.equal(members.db.error, 'port busy');
  assert.equal(members.web.status, 'skipped');
  assert.deepEqual(starts, ['cache']);
  runner.startIfIdle = launch;
  await manager.restart('root', group);
  await wait('running');
  assert.deepEqual(stops, ['cache']);
  assert.deepEqual(starts, ['cache', 'db', 'cache', 'api', 'web']);
});

test('stop drains outstanding launches and cancels queued dependencies', async t => {
  const {manager, runner, starts, stops, wait} = fixture(t);
  const gate = Promise.withResolvers();
  const launch = runner.startIfIdle;
  runner.startIfIdle = async (...args) => { await gate.promise; return launch(...args); };
  await manager.start('root', group);
  assert.equal((await manager.stop('root', group)).status, 'stopping');
  gate.resolve();
  await wait('stopped');
  assert.deepEqual(starts, ['db', 'cache']);
  assert.deepEqual(stops, ['cache', 'db']);
});

test('timeout keeps ownership and failed shutdown prevents duplicate launches', async t => {
  const {manager, runner, starts, wait} = fixture(t);
  const launch = runner.startIfIdle;
  runner.startIfIdle = async (...args) => {
    const result = await launch(...args);
    if (args[1] === 'db') Object.assign(result.run, {readiness: 'failed', error: 'timeout'});
    return result;
  };
  await manager.start('root', group);
  assert.equal((await wait('failed')).db.error, 'timeout');
  const stop = runner.stopOwned;
  runner.stopOwned = async (...args) => args[1] === 'db' ? {runId: args[2], status: 'stopping'} : stop(...args);
  await manager.restart('root', group);
  const members = await wait('failed');
  assert.equal(members.db.owned, true);
  assert.deepEqual(starts, ['db', 'cache']);
  runner.stopOwned = stop;
  await manager.stop('root', group);
  await wait('stopped');
});

test('stopping a compound still reports a reused independent service as running', async t => {
  const {runs, manager} = fixture(t);
  runs.db = {runId: 'existing', status: 'running', readiness: 'ready'};
  const single = {id: 'solo', members: [{id: 'db', dependsOn: []}]};
  const snapshot = () => manager.list('root', runs).solo;
  await manager.start('root', single);
  for (let i = 0; i < 100 && snapshot()?.status !== 'running'; i++) await delay(10);
  assert.equal(snapshot().members.db.status, 'ready');
  await manager.stop('root', single);
  for (let i = 0; i < 100 && snapshot()?.status !== 'stopped'; i++) await delay(10);
  const stopped = snapshot();
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.members.db.status, 'ready');
  assert.equal(stopped.members.db.owned, false);
  assert.equal(runs.db.runId, 'existing');
});
