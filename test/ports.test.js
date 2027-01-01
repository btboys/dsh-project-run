'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {parseLsofListeners, parsePsPgids, parseNetstatListeners, parseParents, occupies} = require('../ports');

test('listener parsers recognize POSIX and Windows socket owner formats', () => {
  const lsof = 'p123\nf12\nn127.0.0.1:8080\nf13\nn[::1]:8080\np456\nf20\nn*:8080\n';
  assert.deepEqual(parseLsofListeners(lsof), [
    {pid: 123, address: '127.0.0.1'}, {pid: 123, address: '::1'}, {pid: 456, address: '*'},
  ]);
  assert.deepEqual(parseLsofListeners(''), []);
  const pgids = parsePsPgids('  123  120\n  456  400\n');
  assert.equal(pgids.get(123), 120);
  assert.equal(pgids.get(456), 400);
  const netstat = [
    'Active Connections',
    '  Proto  Local Address          Foreign Address        State           PID',
    '  TCP    127.0.0.1:8080         0.0.0.0:0              LISTENING       1234',
    '  TCP    [::]:8080              [::]:0                 LISTENING       5678',
    '  TCP    127.0.0.1:50000        127.0.0.1:8080         ESTABLISHED     9999',
    '  TCP    127.0.0.1:8081         127.0.0.1:8080         ESTABLISHED     9999',
    '  UDP    127.0.0.1:8080         *:*                                    4321',
  ].join('\r\n');
  const listeners = parseNetstatListeners(netstat);
  assert.deepEqual(listeners, [{pid: 1234, port: 8080, address: '127.0.0.1'}, {pid: 5678, port: 8080, address: '::'}]);
  const parents = parseParents('100 1\n200 100\n300 200\n');
  assert.equal(parents.get(300), 200);
});

test('listener addresses decide whether they block the requested host', () => {
  assert.equal(occupies('127.0.0.1', '127.0.0.1'), true);
  assert.equal(occupies('*', '127.0.0.1'), true);
  assert.equal(occupies('0.0.0.0', '127.0.0.1'), true);
  assert.equal(occupies('::1', '127.0.0.1'), false);
  assert.equal(occupies('[::1]', '::1'), true);
  assert.equal(occupies('0:0:0:0:0:0:0:1', '::1'), true);
  assert.equal(occupies('::ffff:127.0.0.1', '127.0.0.1'), true);
  assert.equal(occupies('::', '::1'), true);
});
