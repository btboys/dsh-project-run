'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {Readable} = require('node:stream');
const {tempDir, writeFiles} = require('./helpers');
const {createApplication} = require('../application');
const {createProjectRunTool, ACTIONS} = require('../tools');

const SIGNAL = new AbortController().signal;

async function waitFor(fn, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw new Error('waitFor timed out');
}

test('project_run tool scans, configures, starts, logs, restarts, stops and removes configs for the calling session project', async (t) => {
  const root = await tempDir('tool-project-');
  const storage = await tempDir('tool-store-');
  await writeFiles(root, {'package.json': JSON.stringify({scripts: {dev: 'node server.js'}})});
  const app = createApplication(storage);
  t.after(() => app.dispose());
  const session = {};
  const exec = {agent: {session}, signal: SIGNAL};
  const ctx = {workingDirectory: {get: value => value === session ? root : undefined}};
  const tool = createProjectRunTool(ctx, app);

  assert.equal(tool.name, 'project_run');
  assert.equal(tool.host, 'independent');
  assert.deepEqual(tool.parameters.properties.action.enum, ACTIONS);

  const scanned = await tool.execute({action: 'scan'}, exec);
  assert.equal(scanned.candidates.length, 1);
  assert.equal(scanned.configs.length, 1);

  const saved = await tool.execute({action: 'save', config: {
    name: 'Echo', command: process.execPath, args: ['-e', 'console.log("hello tool")'],
  }}, exec);
  assert.equal(saved.saved, true);
  const id = saved.config.id;

  const listed = await tool.execute({action: 'list'}, exec);
  assert.ok(listed.configs.some(config => config.id === id));
  assert.deepEqual(JSON.parse(tool.output.render({}, listed)[0].text), listed);

  const started = await tool.execute({action: 'start', id}, exec);
  assert.ok(['running', 'exited'].includes(started.status));
  await waitFor(async () => (await tool.execute({action: 'list'}, exec)).runs[id].status === 'exited');
  const log = await tool.execute({action: 'log', id}, exec);
  assert.match(log.text, /hello tool/);
  assert.equal(log.exitCode, 0);

  const restarted = await tool.execute({action: 'restart', id}, exec);
  assert.ok(['running', 'exited'].includes(restarted.status));
  await waitFor(async () => (await tool.execute({action: 'list'}, exec)).runs[id].status === 'exited');

  const long = await tool.execute({action: 'save', config: {
    name: 'Long', command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'],
  }}, exec);
  const longId = long.config.id;
  const longRun = await tool.execute({action: 'start', id: longId}, exec);
  assert.equal(longRun.status, 'running');
  await assert.rejects(() => tool.execute({action: 'remove', id: longId}, exec), /正在运行/);
  const stopped = await tool.execute({action: 'stop', id: longId}, exec);
  assert.equal(stopped.status, 'stopped');

  assert.deepEqual(await tool.execute({action: 'remove', id: longId}, exec), {removed: longId});
  assert.deepEqual(await tool.execute({action: 'remove', id}, exec), {removed: id});
  const after = await tool.execute({action: 'list'}, exec);
  assert.ok(after.configs.every(config => config.id !== id && config.id !== longId));
});

test('project_run tool validates call context and arguments', async (t) => {
  const storage = await tempDir('tool-store-');
  const app = createApplication(storage);
  t.after(() => app.dispose());
  const root = await tempDir('tool-project-');
  const session = {};
  const exec = {agent: {session}, signal: SIGNAL};
  const tool = createProjectRunTool({workingDirectory: {get: () => root}}, app);
  const noRoot = createProjectRunTool({workingDirectory: {get: () => undefined}}, app);

  await assert.rejects(() => tool.execute({action: 'list'}, {}), /需要在会话中调用/);
  await assert.rejects(() => noRoot.execute({action: 'list'}, exec), /没有可用的项目目录/);
  await assert.rejects(() => tool.execute({}, exec), /缺少有效的 action/);
  await assert.rejects(() => tool.execute({action: 'save'}, exec), /需要 config 对象/);
  await assert.rejects(() => tool.execute({action: 'start'}, exec), /需要配置 id/);
  await assert.rejects(() => tool.execute({action: 'unknown'}, exec), /不支持的运行配置操作/);
});

test('Host entry registers project_run through the session tools service', async (t) => {
  const home = await tempDir('tool-home-');
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  let entries;
  try {
    const {apply, inject} = await import('../index.mjs');
    assert.ok(inject.includes('tools'));
    const registered = [];
    const disposers = [];
    const ctx = {
      effect(fn) {
        const dispose = fn();
        if (typeof dispose === 'function') disposers.push(dispose);
      },
      webServer: {register: () => () => {}},
      agents: {get: () => undefined},
      workingDirectory: {get: () => undefined},
      tools: {register: tool => { registered.push(tool); return () => {}; }},
    };
    apply(ctx);
    entries = registered;
    for (const dispose of disposers.reverse()) dispose();
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
  }
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, 'project_run');
});

test('Host route returns the real error for an oversize request', async () => {
  const home = await tempDir('tool-home-');
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  let handler;
  const disposers = [];
  try {
    const {apply} = await import('../index.mjs');
    apply({
      effect(fn) {
        const dispose = fn();
        if (typeof dispose === 'function') disposers.push(dispose);
      },
      webServer: {register: route => { handler = route.handler; return () => {}; }},
      agents: {get: () => undefined},
      workingDirectory: {get: () => undefined},
      tools: {register: () => () => {}},
    });
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
  }
  const req = Readable.from([Buffer.alloc(2 * 1024 * 1024 + 1, 0x20)]);
  req.method = 'POST';
  const res = {
    headersSent: false,
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body) { this.body = body; },
  };
  try {
    await handler(req, res);
  } finally {
    for (const dispose of disposers.reverse()) await dispose();
  }
  assert.equal(res.status, 200);
  assert.equal(JSON.parse(res.body).error, '请求内容过大。');
});
