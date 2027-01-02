'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const {tempDir, writeFiles} = require('./helpers');
const {createApplication} = require('../application');
const {createProjectRunTool} = require('../tools');

async function fixture(t) {
  const root = await tempDir();
  const app = createApplication(await tempDir());
  t.after(() => app.dispose());
  const call = (op, fields) => app.dispatch(root, {op, id: 'demo', ...fields});
  const wait = async status => {
    for (let i = 0; i < 250; i++) {
      const run = await call('log');
      if (run.status === status) return run;
      await delay(20);
    }
    assert.fail(`expected ${status}`);
  };
  return {root, app, call, wait};
}

const node = code => ({command: process.execPath, args: ['-e', code]});
const config = {id: 'demo', name: 'demo', ...node('console.log("main", process.env.FILE_VALUE, process.env.MODE)')};

test('both stages see the session checkout directory in PWD', {skip: process.platform === 'win32'}, async t => {
  const {root, app, call, wait} = await fixture(t);
  await writeFiles(root, {'module/marker': 'worktree'});
  const probe = node(`console.log(process.cwd() === process.env.PWD && require('fs').readFileSync('marker', 'utf8'))`);
  await call('save', {config: {...config, ...probe, cwd: 'module', beforeRun: probe}});
  const tool = createProjectRunTool({workingDirectory: {get: () => root}}, app);
  await tool.execute({action: 'start', id: 'demo'}, {agent: {session: {header: {cwd: process.cwd()}}}});
  assert.match((await wait('exited')).text, /worktree[\s\S]*worktree/);
});

test('a config can run from a manually specified worktree root', {skip: process.platform === 'win32'}, async t => {
  const {root, app, call, wait} = await fixture(t);
  const tree = await tempDir('dsh-worktree-');
  const realTree = await fs.realpath(tree);
  await writeFiles(tree, {'module/marker': 'worktree', '.env': 'FILE_VALUE=from-tree'});
  const probe = node(`console.log(process.cwd() === process.env.PWD, require('fs').readFileSync('marker', 'utf8'), process.env.FILE_VALUE)`);
  const saved = await call('save', {config: {...config, ...probe, root: tree, cwd: 'module', envFile: '.env', beforeRun: probe}});
  assert.equal(saved.config.root, realTree);
  await call('start');
  const text = (await wait('exited')).text.replace(/\x1b\[[0-9;]*m/g, '');
  assert.match(text, /true worktree from-tree[\s\S]*true worktree from-tree/);
  const partial = {...config, ...probe};
  const relative = await call('save', {config: {...partial, root: path.relative(await fs.realpath(root), realTree)}});
  assert.equal(relative.config.root, realTree);
  await assert.rejects(() => call('save', {config: {...partial, root: 'missing-worktree'}}), /启动根目录不可用/);
  const cleared = await call('save', {config: {...partial, root: null}});
  assert.equal(cleared.config.root, undefined);
});

test('scan never prepares; both stages share the environment, tool and historical export mask values', async t => {
  const {root, app, call, wait} = await fixture(t);
  const tool = createProjectRunTool({workingDirectory: {get: () => root}}, app);
  await writeFiles(root, {'.env': '# test\nFILE_VALUE=private=fixture\r\nMODE=file'});
  await call('save', {config: {...config, envFile: '.env', env: {MODE: 'explicit'},
    beforeRun: node('console.log("before", process.env.FILE_VALUE, process.env.MODE)')}});
  await call('scan');
  assert.equal((await call('log')).runId, null);
  const {runId} = await call('start');
  assert.match((await wait('exited')).text, /before private=fixture explicit[\s\S]*main private=fixture explicit/);
  const log = await tool.execute({action: 'log', id: 'demo'}, {agent: {session: {}}});
  assert.doesNotMatch(JSON.stringify(log), /private=fixture/);
  await writeFiles(root, {'.env': 'FILE_VALUE=changed'});
  await call('start');
  assert.doesNotMatch((await call('exportLog', {historyId: runId})).text, /private=fixture/);
});

test('failure and cancellation prevent main and pre-task output cannot signal readiness', async t => {
  const {call, wait} = await fixture(t);
  await call('save', {config: {...config, beforeRun: node('process.exit(7)')}});
  await call('start');
  const failed = await wait('failed');
  assert.equal(failed.exitCode, 7);
  assert.doesNotMatch(failed.text, /main/);
  await call('save', {config: {...config, beforeRun: node('console.log("ready");setInterval(()=>{},1000)'),
    readiness: {type: 'log', keyword: 'ready'}}});
  await call('start');
  for (let i = 0; i < 100 && !(await call('log')).text.includes('ready'); i++) await delay(20);
  assert.match((await call('log')).text, /ready/);
  assert.equal((await call('log')).readiness, 'starting');
  assert.equal((await call('stop')).status, 'stopped');
  assert.doesNotMatch((await call('log')).text, /main/);
});

test('compound skips downstream when preparation fails', async t => {
  const {call} = await fixture(t);
  await call('save', {config: {...config, beforeRun: node('setTimeout(() => process.exit(1), 200)')}});
  await call('save', {config: {...config, id: 'web'}});
  const {compound} = await call('saveCompound', {compound: {name: 'pair', members: [
    {id: 'demo', dependsOn: []}, {id: 'web', dependsOn: ['demo']}]}});
  await call('startCompound', {id: compound.id});
  for (let i = 0; i < 200; i++) {
    const state = (await call('list')).compoundRuns[compound.id];
    if (state.status === 'failed') {
      assert.equal(state.members.web.status, 'skipped');
      assert.equal((await call('log', {id: 'web'})).runId, null);
      return;
    }
    await delay(20);
  }
  assert.fail('compound did not settle');
});

test('rejects invalid files and keeps running process on failed restart preflight', async t => {
  const {root, call} = await fixture(t);
  await assert.rejects(call('save', {config: {...config, envFile: '../outside'}}), /环境文件/);
  await call('save', {config: {...config, ...node('setInterval(()=>{},1000)'), envFile: '.env'}});
  await assert.rejects(call('start'), /环境文件/);
  await writeFiles(root, {'.env': 'KEY=value'});
  const {pid} = await call('start');
  await writeFiles(root, {'.env': 'invalid'});
  await assert.rejects(call('restart'), /环境文件/);
  assert.equal((await call('log')).pid, pid);
});

test('restart rejects missing or non-executable preparation files before stopping the old service', async t => {
  const {root, call} = await fixture(t);
  const live = {...config, ...node('setInterval(()=>{},1000)')};
  await call('save', {config: live});
  const {pid} = await call('start');
  await writeFiles(root, {'tasks/plain': 'not executable'});
  const commands = ['./tasks/missing', './tasks'];
  if (process.platform !== 'win32') commands.push('./tasks/plain');
  for (const command of commands) {
    await call('save', {config: {...live, beforeRun: {command}}});
    await assert.rejects(call('restart'), /启动文件不可用/);
    assert.equal((await call('log')).pid, pid);
    process.kill(pid, 0);
  }
});
