'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {Readable} = require('node:stream');
const {tempDir, writeFiles} = require('./helpers');
const {createApplication} = require('../application');
const {createProjectRunTool, ACTIONS, redactLog} = require('../tools');

test('log and export filter hides compound key values even when printed separately', () => {
  for (const key of ['--secret-key', '--secretKey', '-Dsecret.key', '--private_key', '--session-key']) {
    const text = `${key}=fixture1\nfixture2\nfixture3\nfixture4\n--tokenizer=visible`;
    const masked = redactLog(text, {}, [key, 'fixture2', `${key}=fixture3`, `-Dspring-boot.run.arguments=${key}=fixture4 --port=90`]);
    assert.doesNotMatch(masked, /fixture/);
    assert.match(masked, /tokenizer=visible/);
  }
});

const SIGNAL = new AbortController().signal;

test('tool masks launch secrets after rotation and rejects placeholder writes', async t => {
  const root = await tempDir();
  const app = createApplication(await tempDir());
  t.after(() => app.dispose());
  const tool = createProjectRunTool({workingDirectory: {get: () => root}}, app);
  const call = (action, data) => tool.execute({action, ...data}, {agent: {session: {}}});
  const {config: {id}} = await call('save', {config: {name: 'Demo', command: process.execPath,
    env: {KEY: 'fixture-env'}, args: ['-e', 'console.log("ready", process.env.KEY, process.argv[1]); console.error("Authorization: Bearer fixture-auth")', '--', '--token=fixture-arg']}});
  await call('start', {id});
  await waitFor(async () => (await call('list')).runs[id].status === 'exited');
  const save = env => call('save', {config: {id, env}});
  const stored = async () => (await app.dispatch(root, {op: 'list'})).configs[0].env;
  await save({KEY: 'replacement'});
  await assert.rejects(save({KEY: '[REDACTED]'}), /占位符/);
  await assert.rejects(call('save', {config: {id, args: ['--token=****']}}), /占位符/);
  assert.deepEqual(await stored(), {KEY: 'replacement'});
  await save({});
  assert.deepEqual(await stored(), {});
  const log = await call('log', {id});
  assert.match(log.text, /ready/);
  assert.doesNotMatch(JSON.stringify(log), /fixture-/);
  assert.doesNotMatch(tool.output.render({}, log)[0].text, /fixture-/);
  assert.match((await app.dispatch(root, {op: 'log', id})).text, /fixture-env/);
});

test('tool hides spawn errors and rejected input details', async t => {
  const root = await tempDir();
  const app = createApplication(await tempDir());
  t.after(() => app.dispose());
  const tool = createProjectRunTool({workingDirectory: {get: () => root}}, app);
  const call = args => tool.execute(args, {agent: {session: {}}});
  const {config: {id}} = await call({action: 'save', config: {name: 'Missing', command: './fixture-missing'}});
  for (const action of ['start', 'log', 'stop', 'restart']) {
    assert.doesNotMatch(JSON.stringify(await call({action, id})), /fixture-/);
  }
  await assert.rejects(call({action: 'save', config: {id, cwd: 'fixture-dir'}}), e => !e.message.includes('fixture-'));
});

test('tool exposes configuration summaries only and preserves hidden fields on rename', async t => {
  const root = await tempDir();
  const app = createApplication(await tempDir());
  t.after(() => app.dispose());
  const tool = createProjectRunTool({workingDirectory: {get: () => root}}, app);
  const call = (action, config) => tool.execute({action, config}, {agent: {session: {}}});
  const input = {name: 'Local', command: 'java', env: {KEY: 'fixture-env'},
    args: ['-Ddb.password=fixture-jvm', '--token', 'fixture-token'],
    metadata: {nested: {value: 'fixture-meta'}}, issues: ['fixture-issue']};
  await writeFiles(root, {'.run/demo.run.xml': `<component><configuration name="Demo" type="SpringBootApplicationConfigurationType">
    <envs><env name="KEY" value="fixture-candidate"/></envs></configuration></component>`});
  const saved = await call('save', input);
  const scan = await call('scan');
  assert.deepEqual(scan.candidates[0].envKeys, ['KEY']);
  await assert.rejects(call('save', scan.candidates[0]), /摘要/);
  await assert.rejects(call('save', {...saved.config, id: 'missing'}), /找不到/);
  for (const result of [saved, scan, await call('list')]) {
    assert.doesNotMatch(JSON.stringify(result), /fixture-/);
    assert.doesNotMatch(tool.output.render({}, result)[0].text, /fixture-/);
  }
  await call('save', {...saved.config, name: 'Renamed'});
  await call('save', {id: saved.config.id, name: 'Again'});
  const [actual] = (await app.dispatch(root, {op: 'list'})).configs;
  assert.equal(actual.name, 'Again');
  for (const key of ['env', 'args', 'issues']) assert.deepEqual(actual[key], input[key]);
  assert.deepEqual(actual.metadata.nested, input.metadata.nested);
  assert.equal(Object.hasOwn(actual, 'envKeys'), false);
});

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

test('tool forwards compound actions and hides member failures and probe details', async () => {
  const compound = {name: 'Full', members: [{id: 'api', dependsOn: []}, {id: 'web', dependsOn: ['api']}]};
  const saved = {...compound, id: 'full'};
  const config = {id: 'api', readiness: {type: 'log', keyword: 'fixture-keyword'}};
  const run = {id: 'full', status: 'failed', members: {
    api: {status: 'failed', error: 'fixture-command', owned: true},
    web: {status: 'skipped', error: 'fixture-dependency', owned: false},
  }};
  let request;
  const tool = createProjectRunTool({workingDirectory: {get: () => '/root'}}, {
    async dispatch(root, input) {
      assert.equal(root, '/root');
      request = input;
      if (input.op === 'save') return {saved: true, config};
      if (input.op === 'saveCompound') return {saved: true, compound: saved};
      if (input.op === 'removeCompound') return {removed: input.id};
      if (['list', 'scan'].includes(input.op)) {
        return {configs: [config], runs: {}, compounds: [saved], compoundRuns: {full: run}};
      }
      return run;
    },
  });
  const call = async (action, args) => {
    const result = await tool.execute({action, ...args}, {agent: {session: {}}});
    assert.doesNotMatch(tool.output.render({}, result)[0].text, /fixture-/);
    return result;
  };
  const summary = (await call('save', {config})).config;
  assert.equal(summary.readinessType, 'log');
  assert.deepEqual(request.config, config);
  await call('save', {config: {...summary, name: 'Renamed'}});
  assert.equal(request.patchExisting, true);
  assert.equal(Object.hasOwn(request.config, 'readiness'), false);
  assert.equal(Object.hasOwn(request.config, 'readinessType'), false);
  await call('save', {config: {id: 'api', readiness: null}});
  assert.equal(request.config.readiness, null);
  assert.deepEqual((await call('saveCompound', {compound})).compound, saved);
  assert.deepEqual(request, {op: 'saveCompound', compound});
  for (const action of ['list', 'scan']) {
    const result = await call(action);
    assert.deepEqual(result.compounds, [saved]);
    assert.equal(result.compoundRuns.full.members.api.hasError, true);
  }
  for (const action of ['startCompound', 'restartCompound', 'stopCompound', 'removeCompound']) {
    assert.ok(tool.parameters.properties.action.enum.includes(action));
    const result = await call(action, {id: 'full'});
    assert.deepEqual(request, {op: action, id: 'full'});
    if (action !== 'removeCompound') assert.equal(result.members.web.status, 'skipped');
  }
  await assert.rejects(call('startCompound'), /需要配置 id/);
  await assert.rejects(call('saveCompound'), /需要 compound 对象/);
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
    for (const dispose of disposers.reverse()) await dispose();
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
  }
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, 'project_run');
});

test('Host unload unregisters the route and waits for application shutdown', async t => {
  const events = [];
  let finish;
  const stopped = new Promise(resolve => { finish = resolve; });
  t.mock.method(require('../application.js'), 'createApplication', () => ({
    dispose() { events.push('shutdown'); return stopped; },
  }));
  const {apply} = await import('../index.mjs?unload');
  const disposers = [];
  apply({
    effect(fn) { disposers.push(fn()); },
    webServer: {register: () => () => events.push('unregister')},
    tools: {register: () => () => {}},
  });
  const unload = Promise.all(disposers.map(dispose => dispose())).then(() => events.push('done'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['unregister', 'shutdown']);
  finish();
  await unload;
  assert.deepEqual(events, ['unregister', 'shutdown', 'done']);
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

test('tool reports safe readiness and compound errors so the model can correct input', async t => {
  const root = await tempDir();
  const app = createApplication(await tempDir());
  t.after(() => app.dispose());
  const tool = createProjectRunTool({workingDirectory: {get: () => root}}, app);
  const call = (action, data) => tool.execute({action, ...data}, {agent: {session: {}}});
  await assert.rejects(call('save', {config: {name: 'x', command: process.execPath, readiness: {type: 'tcp', port: 0}}}), /就绪端口/);
  await assert.rejects(call('save', {config: {name: 'x', command: process.execPath, readiness: {type: 'http', url: 'http://example.com'}}}), /本机 HTTP/);
  const idle = ['-e', 'setInterval(()=>{},1000)'];
  const api = (await call('save', {config: {name: 'api', command: process.execPath, args: idle}})).config.id;
  const web = (await call('save', {config: {name: 'web', command: process.execPath, args: idle}})).config.id;
  await assert.rejects(call('saveCompound', {compound: {name: 'c', members: [
    {id: api, dependsOn: [web]}, {id: web, dependsOn: [api]},
  ]}}), /循环依赖/);
  await assert.rejects(call('saveCompound', {compound: {name: 'c', members: [{id: 'missing', dependsOn: []}]}}), /找不到组合成员/);
  await assert.rejects(call('startCompound', {id: 'missing'}), /找不到该启动组合/);
  const {compound} = await call('saveCompound', {compound: {name: 'c', members: [{id: api, dependsOn: []}]}});
  await call('startCompound', {id: compound.id});
  await assert.rejects(call('startCompound', {id: compound.id}), /请先停止组合/);
  await assert.rejects(call('saveCompound', {compound: {name: 'c2', id: compound.id, members: [{id: web, dependsOn: []}]}}), /停止组合/);
  await call('stopCompound', {id: compound.id});
});
