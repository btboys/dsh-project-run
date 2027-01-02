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

test('log cursor handles split UTF-8, eviction, final output and restart', async t => {
  const {root, runner} = await project();
  t.after(() => runner.dispose());
  const script = `
    const bytes = Buffer.from('中文🙂');
    process.stdout.write(bytes.subarray(0, 2));
    setTimeout(() => process.stdout.write(bytes.subarray(2)), 20);
    const timer = setInterval(() => {
      if (!require('fs').existsSync('go')) return;
      clearInterval(timer);
      process.stdout.write('🙂'.repeat(70000) + '尾');
    }, 20);`;
  await runner.save(root, {id: 'delta', name: 'Delta', command: NODE, args: ['-e', script]});
  const read = opts => runner.log(root, 'delta', undefined, opts);
  await runner.start(root, 'delta');
  await waitFor(async () => (await read()).text.includes('中文🙂'));
  const first = await read();
  assert.ok(first.runId);
  assert.equal((await read(first)).text, '');
  await fs.writeFile(path.join(root, 'go'), '');
  await waitFor(async () => (await read()).status === 'exited');
  const last = await read(first);
  assert.equal(last.reset, true);
  assert.equal(last.truncated, true);
  assert.match(last.text, /^…\[较早日志已截断\]…\n(?:🙂)+尾$/u);
  assert.equal((await read(last)).text, '');
  assert.equal((await read({...last, cursor: last.cursor - 1})).text, '尾');
  assert.equal((await read({...last, cursor: last.cursor + 1})).reset, true);
  await runner.restart(root, 'delta');
  await waitFor(async () => (await read()).status === 'exited');
  const again = await read(last);
  assert.notEqual(again.runId, last.runId);
  assert.equal(again.reset, true);
  assert.equal(again.text, last.text);
});

function sleepScript(prefix = 'hello') {
  return `${prefix}; setInterval(() => {}, 1000)`;
}

test('restart keeps the original process alive on preflight errors and reports spawn failure', async t => {
  const {root, runner} = await project();
  t.after(() => runner.dispose());
  const config = {id: 'live', name: 'Live', command: NODE, args: ['-e', sleepScript('void 0')]};
  await runner.save(root, config);
  const {pid} = await runner.start(root, config.id);
  const dir = path.join(root, 'gone');
  await fs.mkdir(dir);
  for (const [patch, expected] of [
    [{command: '  '}, /启动命令为空/], [{issues: ['draft']}, /未解决/],
    [{command: '../outside'}, /项目外部/], [{command: './missing-executable'}, /启动文件不可用/],
    [{cwd: 'gone'}, /工作目录不可用/],
  ]) {
    await runner.save(root, {...config, ...patch});
    if (patch.cwd) await fs.rmdir(dir);
    await assert.rejects(runner.restart(root, config.id), expected);
    const live = await runner.log(root, config.id);
    assert.equal(live.status, 'running');
    assert.equal(live.pid, pid);
    process.kill(pid, 0);
  }
  await runner.save(root, {...config, command: 'missing-dsh-test-executable', env: {PATH: root}});
  const failed = await runner.restart(root, config.id);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /ENOENT/);
});

test('restart never replaces a process when shutdown times out', {skip: process.platform === 'win32'}, async t => {
  const {root, runner} = await project();
  await runner.save(root, {id: 'slow', name: 'Slow', command: NODE, args: ['-e', sleepScript('void 0')]});
  const {pid} = await runner.start(root, 'slow');
  const kill = process.kill.bind(process);
  const signals = t.mock.method(process, 'kill', (target, signal) =>
    Math.abs(target) === pid && signal ? true : kill(target, signal));
  try {
    await assert.rejects(runner.restart(root, 'slow'), /停止超时/);
    const state = await runner.log(root, 'slow');
    assert.equal(state.status, 'stopping');
    assert.equal(state.pid, pid);
    kill(pid, 0);
  } finally {
    signals.mock.restore();
    await runner.dispose();
  }
});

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

test('saveNew loads once per batch, isolates invalid entries and skips unchanged writes', async t => {
  const {root, runner} = await project();
  t.after(() => runner.dispose());
  const reads = t.mock.method(fs, 'readFile').mock;
  const writes = t.mock.method(fs, 'writeFile').mock;
  const batch = Array.from({length: 300}, (_, i) => ({id: `c${i}`, name: `Run ${i}`, command: NODE}));
  batch.splice(150, 0, {id: 'bad', name: '', command: NODE});
  for (const initial of [true, false]) {
    reads.resetCalls();
    writes.resetCalls();
    const start = performance.now();
    const result = await runner.saveNew(root, batch);
    t.diagnostic(`${initial ? 'first' : 'again'}: ${(performance.now() - start).toFixed(1)} ms, reads=${reads.callCount()}, writes=${writes.callCount()}`);
    assert.deepEqual(result.errors.map(e => e.id), ['bad']);
    assert.equal(result.added.length, initial ? 300 : 0);
    assert.equal(result.skipped.length, initial ? 0 : 300);
    assert.equal(reads.callCount(), 1);
    assert.equal(writes.callCount(), initial ? 1 : 0);
  }
  assert.equal((await runner.list(root)).configs.length, 300);
});

test('saveNew rejects a failed atomic replacement without losing the previous file', async t => {
  const {root, storage, runner} = await project();
  t.after(() => runner.dispose());
  const {config} = await runner.save(root, {name: 'Original', command: NODE});
  const dir = path.join(storage, 'projects');
  const files = await fs.readdir(dir);
  t.mock.method(fs, 'rename', async () => { throw new Error('rename failed'); });
  await assert.rejects(runner.saveNew(root, [{name: 'New', command: NODE}]), /rename failed/);
  assert.deepEqual((await runner.list(root)).configs, [config]);
  assert.deepEqual(await fs.readdir(dir), files);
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

test('save validates cwd confinement, config fields and execution issues', async (t) => {
  const {root, runner} = await project();
  t.after(() => runner.dispose());
  await assert.rejects(() => runner.save(root, {id: 'a', name: 'A', cwd: '../outside', command: NODE, args: [], env: {}}), /位于当前项目内/);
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

test('save rejects a cwd symlink that escapes the project', async t => {
  const {root, runner} = await project();
  t.after(() => runner.dispose());
  const outside = await tempDir('outside-');
  try {
    await fs.symlink(outside, path.join(root, 'escape'));
  } catch (error) {
    if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(error.code)) {
      t.skip('Windows 未开启符号链接权限，跳过符号链接夹具');
      return;
    }
    throw error;
  }
  await assert.rejects(() => runner.save(root, {id: 'b', name: 'B', cwd: 'escape', command: NODE, args: [], env: {}}), /符号链接/);
});

test('another project starts while the first project is stopping', {skip: process.platform === 'win32'}, async t => {
  const root = await tempDir(), other = await tempDir();
  const runner = createRunner(await tempDir(), {graceMs: 1000});
  t.after(() => runner.dispose());
  const config = {id: 'same', name: 'Live', command: NODE, args: ['-e', sleepScript('void 0')]};
  await runner.save(root, {...config, args: ['-e', sleepScript('process.on("SIGTERM", () => {}); console.log("ready")')]});
  await runner.save(other, config);
  const first = await runner.start(root, 'same');
  await waitFor(async () => (await runner.log(root, 'same')).text.includes('ready'));
  const stopping = runner.stop(root, 'same');
  await waitFor(async () => (await runner.log(root, 'same')).status === 'stopping');
  const second = await runner.start(other, 'same');
  assert.equal(second.status, 'running');
  assert.equal((await runner.log(root, 'same')).status, 'stopping');
  process.kill(first.pid, 'SIGKILL');
  await stopping;
  await runner.dispose();
  assert.equal((await runner.log(other, 'same')).status, 'stopped');
});

test('project aliases serialize saves and duplicate starts', async t => {
  const {root, runner, storage} = await project();
  t.after(() => runner.dispose());
  const alias = path.join(storage, 'alias');
  await fs.symlink(root, alias, 'junction');
  const config = {name: 'Live', command: NODE, args: ['-e', sleepScript('void 0')]};
  await Promise.all(Array.from({length: 16}, (_, i) => runner.save(i % 2 ? root : alias, {...config, id: `id${i}`})));
  assert.equal((await runner.list(root)).configs.length, 16);
  const results = await Promise.allSettled([runner.start(root, 'id0'), runner.start(alias, 'id0')]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.match(results.find(r => r.status === 'rejected').reason.message, /已在运行/);
  await runner.dispose();
  await assert.rejects(runner.save(root, config), /卸载/);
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
