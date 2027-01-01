'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {setTimeout: delay} = require('node:timers/promises');
const {createApplication} = require('../application');
const {tempDir} = require('./helpers');

async function fixture(t) {
  const root = await tempDir(), storage = await tempDir();
  const app = createApplication(storage);
  t.after(() => app.dispose());
  const call = (op, fields) => app.dispatch(root, {op, ...fields});
  for (const id of ['api', 'web']) {
    await call('save', {config: {id, name: id, command: process.execPath,
      args: ['-e', id === 'api' ? `setTimeout(() => {require('fs').writeFileSync('ready',''); console.log('listening')}, 180); setInterval(()=>{},1000)`
        : `if (!require('fs').existsSync('ready')) process.exit(2); console.log('online'); setInterval(()=>{},1000)`],
      readiness: {type: 'log', keyword: id === 'api' ? 'listening' : 'online', timeoutMs: 5000}}});
  }
  const compound = {name: 'Stack', members: [{id: 'web', dependsOn: ['api']}, {id: 'api', dependsOn: []}]};
  return {root, storage, call, compound};
}

test('compound definitions survive scan and reload, reject invalid graphs and protect references', async t => {
  const {root, storage, call, compound} = await fixture(t);
  for (const members of [[], [{id: 'missing'}], [{id: 'api'}, {id: 'api'}], [{id: 'api', dependsOn: ['web']}],
    [compound.members[0], {id: 'api', dependsOn: ['web']}], [{id: 'web', dependsOn: ['web']}]]) {
    await assert.rejects(call('saveCompound', {compound: {...compound, members}}));
  }
  const {compound: saved} = await call('saveCompound', {compound: {...compound, env: {secret: 'x'}}});
  assert.deepEqual(saved, {...compound, id: saved.id});
  const other = createApplication(storage);
  t.after(() => other.dispose());
  assert.deepEqual((await other.scan(root)).compounds, [saved]);
  assert.deepEqual((await other.scan(await tempDir())).compounds, []);
  await assert.rejects(call('remove', {id: 'api'}), /Stack/);
  await call('saveCompound', {compound: {...saved, members: [{id: 'web'}]}});
  await call('remove', {id: 'api'});
  await call('removeCompound', {id: saved.id});
  assert.deepEqual((await call('list')).compounds, []);
});

test('real compound waits for independent service and preserves its instance through restart and stop', async t => {
  const {call, compound} = await fixture(t);
  const {compound: {id}} = await call('saveCompound', {compound});
  const api = await call('start', {id: 'api'});
  async function until(status) {
    for (let i = 0; i < 300; i++) {
      const snapshot = await call('list');
      const job = snapshot.compoundRuns[id];
      if (job.status === 'failed') assert.fail(JSON.stringify(job));
      if (job.status === status) return snapshot.runs;
      await delay(30);
    }
    assert.fail(`timeout waiting for ${status}`);
  }
  await call('startCompound', {id});
  await assert.rejects(call('removeCompound', {id}), /停止/);
  const first = await until('running');
  assert.equal(first.web.readiness, 'ready');
  await call('restartCompound', {id});
  const second = await until('running');
  assert.notEqual(second.web.runId, first.web.runId);
  await call('stopCompound', {id});
  const final = await until('stopped');
  assert.equal(final.api.runId, api.runId);
  assert.equal(final.api.status, 'running');
  assert.notEqual(final.web.status, 'running');
  const stopped = (await call('list')).compoundRuns[id];
  assert.ok(['ready', 'running'].includes(stopped.members.api.status));
  assert.equal(stopped.members.web.status, 'stopped');
});
