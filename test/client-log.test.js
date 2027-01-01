'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync(require.resolve('../client.js'), 'utf8');
const helpers = source.slice(source.indexOf('function mergeLog'), source.indexOf('function ProjectRunPanel'));
const merge = new Function(helpers + '\nreturn mergeLog;')();

test('bound incremental text without splitting surrogate pairs and accept legacy snapshots', () => {
  const previous = {runId: 'a', text: '😀' + 'x'.repeat(128 * 1024 - 2)};
  const marker = '…[较早日志已截断]…\n';
  previous.text = 'x'.repeat(marker.length) + previous.text.slice(0, -marker.length);
  const next = merge(previous, {runId: 'a', reset: false, text: '尾'});
  assert.equal(next.text, marker + 'x'.repeat(128 * 1024 - marker.length - 2) + '尾');
  assert.equal(merge(next, {text: 'snapshot'}).text, 'snapshot');
});

test('panel serializes slow reads, resumes per config, drains exit and discards stale runs', async t => {
  const document = new EventTarget();
  const selectedIdRef = {current: 'a'};
  const reads = [], outputs = [];
  const rpc = async (_, op, args) => {
    if (op === 'list') return {configs: [{id: 'a'}, {id: 'b'}]};
    return new Promise(resolve => reads.push({args, resolve}));
  };
  const effect = source.slice(source.indexOf('const logs = new Map()'), source.indexOf('}, [sessionId, applyData]);', source.indexOf('const logs = new Map()')));
  const start = new Function('document', 'rpc', 'selectedIdRef', 'setOutput', helpers + `
    const polling = {}, sessionId = 's', applyData = () => {}, setError = e => { if (e) throw Error(e); }, setLoading = () => {};
    ${effect.slice(0, effect.indexOf('return () =>'))}
    return polling.current;`);
  const poll = start(document, rpc, selectedIdRef, out => outputs.push(out.text));
  t.after(poll.stop);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const visibility = hidden => { document.hidden = hidden; document.dispatchEvent(new Event('visibilitychange')); };
  await flush();
  reads[0].resolve({runId: 'one', cursor: 1, reset: true, text: '中'});
  await flush();
  visibility(true);
  await poll.wake();
  assert.equal(reads.length, 1);
  visibility(false);
  await flush();
  assert.deepEqual(reads[1].args, {id: 'a', runId: 'one', cursor: 1});
  reads[1].resolve({status: 'exited', runId: 'one', cursor: 2, reset: false, text: '尾'});
  await flush();
  const slow = poll.wake();
  await flush();
  selectedIdRef.current = 'b';
  await poll.wake();
  await poll.wake();
  assert.equal(reads.length, 3);
  reads[2].resolve({text: 'stale'});
  await flush();
  assert.equal(reads[3].args.runId, undefined);
  reads[3].resolve({runId: 'b', cursor: 1, reset: true, text: '乙'});
  await slow;
  selectedIdRef.current = 'a';
  const restart = poll.wake();
  await flush();
  assert.deepEqual(reads[4].args, {id: 'a', runId: 'one', cursor: 2});
  reads[4].resolve({runId: 'two', cursor: 1, reset: true, text: '新'});
  await restart;
  assert.deepEqual(outputs, ['中', '中尾', '乙', '新']);
});
