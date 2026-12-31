'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {tempDir} = require('./helpers');
const {createRunner} = require('../runner');

const NODE = process.execPath;

async function waitFor(fn, timeout = 4000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  throw new Error('waitFor timed out');
}

async function project() {
  const root = await tempDir('run-project-');
  const storage = await tempDir('run-store-');
  const runner = createRunner(storage, {graceMs: 150});
  return {root, storage, runner};
}

function sleepScript(prefix = 'hello') {
  return `${prefix}; setInterval(() => {}, 1000)`;
}

test('save, list, persistence and start/stop/log lifecycle', async (t) => {
  const {root, storage, runner} = await project();
  t.after(() => runner.dispose());
  const saved = await runner.save(root, {id: 'c1', name: 'Echo', cwd: '.', command: NODE,
    args: ['-e', 'console.log("hello"); setTimeout(() => console.log("bye"), 40)'], env: {}});
  assert.equal(saved.saved, true);
  assert.equal(saved.config.cwd, '.');
  let data = await runner.list(root);
  assert.equal(data.configs.length, 1);
  assert.equal(data.runs.c1.status, 'idle');
  const started = await runner.start(root, 'c1');
  assert.equal(started.status, 'running');
  await assert.rejects(() => runner.start(root, 'c1'), /已在运行/);
  await waitFor(async () => (await runner.list(root)).runs.c1.status === 'exited');
  data = await runner.list(root);
  assert.equal(data.runs.c1.exitCode, 0);
  const log = await runner.log(root, 'c1');
  assert.equal(log.status, 'exited');
  assert.match(log.text, /hello/);
  assert.match(log.text, /bye/);

  const again = createRunner(storage);
  const persisted = await again.list(root);
  assert.equal(persisted.configs.length, 1);
  assert.equal(persisted.configs[0].name, 'Echo');
  assert.equal(persisted.runs.c1.status, 'idle');
  await again.dispose();
  await runner.dispose();
});

test('nonzero exit is reported as failed with exit code', async (t) => {
  const {root, runner} = await project();
  t.after(() => runner.dispose());
  await runner.save(root, {id: 'fail', name: 'Fail', cwd: '.', command: NODE,
    args: ['-e', 'console.error("oops"); process.exit(3)'], env: {}});
  await runner.start(root, 'fail');
  await waitFor(async () => (await runner.list(root)).runs.fail.status === 'failed');
  const log = await runner.log(root, 'fail');
  assert.equal(log.exitCode, 3);
  assert.match(log.text, /oops/);
  await runner.dispose();
});

test('missing executable becomes failed with an error', async (t) => {
  const {root, runner} = await project();
  t.after(() => runner.dispose());
  await runner.save(root, {id: 'missing', name: 'Missing', cwd: '.', command: '/no/such/executable-xyz', args: [], env: {}});
  const started = await runner.start(root, 'missing');
  assert.equal(started.status, 'failed');
  assert.ok(started.error);
  await runner.dispose();
});

test('stop terminates the spawned process tree and rejects duplicate/active removals', async (t) => {
  const {root, runner} = await project();
  t.after(() => runner.dispose());
  const script = `const {spawn} = require('node:child_process');
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
    console.log('PARENT ' + process.pid + ' CHILD ' + child.pid);
    setInterval(() => {}, 1000);`;
  await runner.save(root, {id: 'tree', name: 'Tree', cwd: '.', command: NODE, args: ['-e', script], env: {}});
  const started = await runner.start(root, 'tree');
  assert.equal(started.status, 'running');
  let childPid;
  await waitFor(async () => {
    const text = (await runner.log(root, 'tree')).text;
    const match = /PARENT (\d+) CHILD (\d+)/.exec(text);
    if (match) { childPid = Number(match[2]); return true; }
    return false;
  });
  assert.ok(childPid > 0);
  await assert.rejects(() => runner.remove(root, 'tree'), /正在运行/);
  const stopped = await runner.stop(root, 'tree');
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.id, 'tree');
  for (const pid of [started.pid, childPid]) {
    await waitFor(() => {
      try { process.kill(pid, 0); return false; }
      catch { return true; }
    }, 1500);
  }
  await runner.remove(root, 'tree');
  assert.equal((await runner.list(root)).configs.length, 0);
  await runner.dispose();
});

test('restart replaces the process and stale exits do not overwrite the new run', async (t) => {
  const {root, runner} = await project();
  t.after(() => runner.dispose());
  await runner.save(root, {id: 'r', name: 'Restart', cwd: '.', command: NODE,
    args: ['-e', sleepScript('console.log("run " + process.pid)')], env: {}});
  const first = await runner.start(root, 'r');
  assert.equal(first.status, 'running');
  const second = await runner.restart(root, 'r');
  assert.equal(second.status, 'running');
  assert.notEqual(second.pid, first.pid);
  await waitFor(() => {
    try { process.kill(first.pid, 0); return false; } catch { return true; }
  }, 1500);
  const data = await runner.list(root);
  assert.equal(data.runs.r.status, 'running');
  assert.equal(data.runs.r.pid, second.pid);
  await waitFor(async () => (await runner.log(root, 'r')).text.includes(`run ${second.pid}`));
  await runner.stop(root, 'r');
  await runner.dispose();
});

test('saveNew never overwrites existing configs and deduplicates by discovery identity', async (t) => {
  const {root, runner} = await project();
  t.after(() => runner.dispose());
  const original = {id: 'idea-1', name: 'Orders', kind: 'idea', cwd: '.', command: 'mvn',
    args: ['spring-boot:run'], env: {}, issues: [],
    metadata: {moduleDir: 'app', moduleClass: 'x', mainClass: 'com.example.App'}};
  await runner.save(root, original);
  const newFront = {id: 'front-1', name: 'web · dev', kind: 'frontend', cwd: '.', command: 'pnpm', args: ['run', 'dev'], env: {},
    metadata: {packageDir: '.', script: 'dev'}};
  const merged = await runner.saveNew(root, [
    {...original, name: 'Overwritten?', env: {BAD: '1'}},
    {id: 'spring-1', name: 'Orders auto', kind: 'spring', cwd: '.', command: 'mvn', args: ['spring-boot:run'], env: {},
      metadata: {moduleDir: 'app', mainClass: 'com.example.App'}},
    newFront,
  ]);
  assert.deepEqual(merged.added, ['front-1']);
  assert.equal(merged.errors.length, 0);
  const data = await runner.list(root);
  assert.equal(data.configs.length, 2);
  const idea = data.configs.find(c => c.id === 'idea-1');
  assert.equal(idea.name, 'Orders');
  assert.deepEqual(idea.env, {});
  const second = await runner.saveNew(root, [newFront]);
  assert.deepEqual(second.added, []);
});

test('save validates cwd confinement, symlinks, config fields and execution issues', async (t) => {
  const {root, runner} = await project();
  t.after(() => runner.dispose());
  const outside = await tempDir('outside-');
  await fs.symlink(outside, path.join(root, 'escape'));
  await assert.rejects(() => runner.save(root, {id: 'a', name: 'A', cwd: '../outside', command: NODE, args: [], env: {}}), /位于当前项目内/);
  await assert.rejects(() => runner.save(root, {id: 'b', name: 'B', cwd: 'escape', command: NODE, args: [], env: {}}), /符号链接/);
  await assert.rejects(() => runner.save(root, {id: 'c', name: '', cwd: '.', command: 'x', args: [], env: {}}), /不能为空/);
  await assert.rejects(() => runner.save(root, {id: 'd', name: 'D', cwd: '.', command: 'x', args: 'not-array', env: {}}), /启动参数无效/);
  await assert.rejects(() => runner.save(root, {id: 'e', name: 'E', cwd: '.', command: 'x', args: [], env: {'1BAD': 'x'}}), /环境变量名无效/);
  await assert.rejects(() => runner.save(root, undefined), /配置格式无效/);
  await assert.rejects(() => runner.save(root, null), /配置格式无效/);
  await runner.save(root, {id: 'draft', name: 'Draft', cwd: '.', command: '', args: [], env: {}, issues: ['需要人工确认']});
  await assert.rejects(() => runner.start(root, 'draft'), /未解决的识别问题/);
  const draft = (await runner.list(root)).configs.find(c => c.id === 'draft');
  assert.deepEqual(draft.issues, ['需要人工确认']);
  await runner.dispose();
});

test('dispose stops active runs', async () => {
  const {root, runner} = await project();
  await runner.save(root, {id: 'live', name: 'Live', cwd: '.', command: NODE, args: ['-e', sleepScript()], env: {}});
  const started = await runner.start(root, 'live');
  await runner.dispose();
  await waitFor(() => {
    try { process.kill(started.pid, 0); return false; } catch { return true; }
  }, 1500);
});

test('dispose waits for an in-flight start and leaves no spawned process behind', async () => {
  const {root, runner} = await project();
  await runner.save(root, {id: 'race', name: 'Race', cwd: '.', command: NODE, args: ['-e', sleepScript()], env: {}});
  const realRealpath = fs.realpath;
  let calls = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  fs.realpath = async (...args) => {
    calls++;
    if (calls === 2) await gate;
    return realRealpath(...args);
  };
  let started = null;
  try {
    const startPromise = runner.start(root, 'race');
    await waitFor(() => calls >= 2, 1000);
    const disposePromise = runner.dispose();
    release();
    started = await startPromise.catch(() => null);
    await disposePromise;
  } finally {
    fs.realpath = realRealpath;
  }
  if (started && started.pid) {
    await waitFor(() => {
      try { process.kill(started.pid, 0); return false; } catch { return true; }
    }, 1500);
  }
  const after = await runner.list(root);
  assert.equal(after.runs.race.status, 'idle');
});
