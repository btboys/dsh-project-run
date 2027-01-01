'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const {once} = require('node:events');
const {setTimeout: delay} = require('node:timers/promises');
const {tempDir} = require('./helpers');
const {createRunner} = require('../runner');

const live = 'setInterval(() => {}, 1000)';

async function setup(t) {
  const runner = createRunner(await tempDir(), {graceMs: 150});
  const root = await tempDir();
  t.after(() => runner.dispose());
  const save = (readiness, script = live, id = 'service') => runner.save(root, {
    id, name: id, command: process.execPath, args: ['-e', script], readiness,
  });
  const wait = async predicate => {
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      const state = await runner.log(root, 'service');
      if (predicate(state)) return state;
      await delay(20);
    }
    assert.fail('service state timeout');
  };
  return {runner, root, save, wait};
}

async function listen(t) {
  const server = net.createServer(socket => socket.end());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { if (server.listening) server.close(); });
  return server;
}

test('validate readiness before saving, default the timeout and allow clearing the check', async t => {
  const {runner, root, save} = await setup(t);
  for (const check of [{type: 'tcp', port: 65536}, {type: 'tcp', port: 0}, {type: 'log', keyword: ' '},
    {type: 'log', keyword: 'ok', timeoutMs: 0}, {type: 'other'},
    ...['http://example.com', 'http://127.0.0.1@other', 'http://user@localhost', 'https://localhost',
      'http://[::1]:0', 'invalid'].map(url => ({type: 'http', url}))]) {
    await assert.rejects(save(check), /就绪/);
  }
  assert.equal((await save({type: 'tcp', port: 5000})).config.readiness.timeoutMs, 30000);
  await runner.save(root, {id: 'service', readiness: null}, true);
  assert.equal((await runner.list(root)).configs[0].readiness, undefined);
});

test('an occupied external port blocks spawn and keeps the previous run alive on changed-port restart', async t => {
  const {runner, root, save} = await setup(t);
  const server = await listen(t);
  const port = server.address().port;
  await save({type: 'tcp', port});
  await assert.rejects(runner.start(root, 'service'), /占用/);
  assert.equal((await runner.list(root)).runs.service.status, 'idle');
  await save(null);
  const first = await runner.start(root, 'service');
  await save({type: 'http', url: `http://localhost:${port}/health`});
  await assert.rejects(runner.restart(root, 'service'), /占用/);
  assert.equal((await runner.list(root)).runs.service.runId, first.runId);
  assert.equal(server.listening, true);
});

test('TCP reservation prevents a parallel false positive and is released on stop', async t => {
  const {runner, root, save, wait} = await setup(t);
  const server = await listen(t);
  const port = server.address().port;
  server.close();
  await save({type: 'tcp', port}, `require('net').createServer().listen(${port}, '127.0.0.1')`);
  await save({type: 'tcp', port}, live, 'other');
  assert.equal((await runner.start(root, 'service')).readiness, 'starting');
  await assert.rejects(runner.start(root, 'other'), /占用/);
  await wait(s => s.readiness === 'ready');
  await runner.restart(root, 'service');
  await wait(s => s.readiness === 'ready');
  await runner.stop(root, 'service');
  await runner.start(root, 'other');
});

test('HTTP probes require a 2xx response and never follow redirects', async t => {
  const {runner, root, save, wait} = await setup(t);
  const server = await listen(t);
  const port = server.address().port;
  server.close();
  await save({type: 'http', url: `http://localhost:${port}/health?ok=1`}, `
    let count = 0;
    require('http').createServer((req, res) => {
      console.log(req.url);
      res.writeHead([503, 302, 204][count++] || 204, {Location: '/redirect'});
      res.end();
    }).listen(${port}, '127.0.0.1');`);
  await runner.start(root, 'service');
  const result = await wait(s => s.readiness === 'ready');
  assert.deepEqual(result.text.match(/^\/.*$/gm), Array(3).fill('/health?ok=1'));
});

test('log matching spans chunks; only the original launch can be stopped by its owner', async t => {
  const {runner, root, save, wait} = await setup(t);
  await save({type: 'log', keyword: '[启动]'}, `process.stdout.write('[启'); setTimeout(() => console.log('动]'), 30); ${live}`);
  const results = await Promise.all([runner.startIfIdle(root, 'service'), runner.startIfIdle(root, 'service')]);
  assert.equal(results.filter(s => s.started).length, 1);
  const {runId} = await wait(s => s.readiness === 'ready');
  assert.ok(results.every(s => s.run.runId === runId));
  const next = await runner.restart(root, 'service');
  assert.equal(await runner.stopOwned(root, 'service', runId), null);
  assert.equal((await runner.list(root)).runs.service.status, 'running');
  const stopped = await runner.stopOwned(root, 'service', next.runId);
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.readiness, null);
});

test('timeout does not kill the process; early clean exit fails readiness', async t => {
  const {runner, root, save, wait} = await setup(t);
  await save({type: 'log', keyword: 'ready', timeoutMs: 50});
  await runner.start(root, 'service');
  const late = await wait(s => s.readiness === 'failed');
  assert.equal(late.status, 'running');
  assert.match(late.error, /超时/);
  await save({type: 'log', keyword: 'ready'}, 'process.exit(0)');
  await runner.restart(root, 'service');
  const early = await wait(s => s.status === 'failed');
  assert.equal(early.readiness, 'failed');
  assert.match(early.error, /就绪前退出/);
});

test('adding a readiness probe for the running service own port allows restart', async t => {
  const {runner, root, save, wait} = await setup(t);
  const probe = await listen(t);
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const script = `require('http').createServer((q, r) => r.end('ok')).listen(${port}, '127.0.0.1'); ${live}`;
  await save(null, script);
  const first = await runner.start(root, 'service');
  await delay(150);
  await runner.save(root, {id: 'service', readiness: {type: 'http', url: `http://127.0.0.1:${port}/health`, timeoutMs: 3000}}, true);
  const next = await runner.restart(root, 'service');
  assert.notEqual(next.runId, first.runId);
  await wait(s => s.readiness === 'ready');
});

test('restart keeps the old process alive when its probe failed and another process took the port', async t => {
  const {runner, root, save, wait} = await setup(t);
  const probe = await listen(t);
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  await save({type: 'http', url: `http://127.0.0.1:${port}/health`, timeoutMs: 120}, live);
  const first = await runner.start(root, 'service');
  await wait(s => s.readiness === 'failed');
  const external = net.createServer(socket => socket.end());
  external.listen(port, '127.0.0.1');
  await once(external, 'listening');
  t.after(() => { if (external.listening) external.close(); });
  await assert.rejects(runner.restart(root, 'service'), /占用/);
  const current = await runner.log(root, 'service');
  assert.equal(current.runId, first.runId);
  assert.equal(current.status, 'running');
});

test('a listener on another loopback address does not make the restart port owned', async t => {
  const {runner, root, save, wait} = await setup(t);
  const probe = await listen(t);
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const v6 = net.createServer(socket => socket.end());
  try {
    await new Promise((resolve, reject) => {
      v6.once('error', reject);
      v6.listen(port, '::1', resolve);
    });
  } catch (error) {
    t.skip(`::1 unavailable: ${error.code || error.message}`);
    return;
  }
  await new Promise(resolve => v6.close(resolve));
  await save(null, `require('net').createServer().listen(${port}, '::1'); ${live}`);
  const first = await runner.start(root, 'service');
  await delay(150);
  const external = net.createServer(socket => socket.end());
  external.listen(port, '127.0.0.1');
  await once(external, 'listening');
  t.after(() => { if (external.listening) external.close(); });
  await runner.save(root, {id: 'service', readiness: {type: 'tcp', port, timeoutMs: 2000}}, true);
  await assert.rejects(runner.restart(root, 'service'), /占用/);
  const current = await runner.log(root, 'service');
  assert.equal(current.runId, first.runId);
  assert.equal(current.status, 'running');
});
