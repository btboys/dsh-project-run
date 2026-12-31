'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8');
const start = source.indexOf('// ---- log highlighting');
const end = source.indexOf('// ---- end log highlighting');
const highlightLog = new Function(source.slice(start, end) + '\nreturn highlightLog;')();

function hasToken(tokens, fragment, cls) {
  return tokens.some(token => token.text.includes(fragment) && token.cls === cls);
}

test('log highlight classifies timestamps, levels, exceptions and stack frames', () => {
  const text = [
    '2026-12-31 23:00:00.123 INFO 123 --- [main] c.e.App : Started "demo" in 1.5s',
    'WARN retrying',
    'ERROR boom',
    'Caused by: java.lang.IllegalStateException: bad',
    '\tat com.example.App.main(App.java:10)',
    '',
  ].join('\n');
  const tokens = highlightLog(text);
  assert.equal(tokens.map(token => token.text).join(''), text);
  assert.ok(hasToken(tokens, '2026-12-31 23:00:00.123', 'dpr-hl-muted'));
  assert.ok(hasToken(tokens, 'INFO', 'dpr-hl-success'));
  assert.ok(hasToken(tokens, '"demo"', 'dpr-hl-string'));
  assert.ok(hasToken(tokens, '1.5', 'dpr-hl-number'));
  assert.ok(hasToken(tokens, 'WARN', 'dpr-hl-warn'));
  assert.ok(hasToken(tokens, 'ERROR', 'dpr-hl-error'));
  assert.ok(hasToken(tokens, 'Caused by: java.lang.IllegalStateException: bad', 'dpr-hl-error'));
  assert.ok(hasToken(tokens, 'at com.example.App.main(App.java:10)', 'dpr-hl-muted'));
});

test('log highlight colors code tokens only on code-like lines', () => {
  const code = highlightLog('const x = "hello"; // note');
  assert.ok(hasToken(code, 'const', 'dpr-hl-keyword'));
  assert.ok(hasToken(code, '"hello"', 'dpr-hl-string'));
  assert.ok(hasToken(code, '// note', 'dpr-hl-comment'));

  const json = highlightLog('{"ok": true, "n": 2}');
  assert.ok(hasToken(json, 'true', 'dpr-hl-keyword'));
  assert.ok(hasToken(json, '2', 'dpr-hl-number'));

  const prose = highlightLog("Started in 2s, don't wait for 'quoted'");
  assert.ok(!hasToken(prose, 'in', 'dpr-hl-keyword'));
  assert.ok(!hasToken(prose, 'for', 'dpr-hl-keyword'));
  assert.equal(prose.map(token => token.text).join(''), "Started in 2s, don't wait for 'quoted'");
  assert.ok(hasToken(prose, "'quoted'", 'dpr-hl-string'));
});

test('log highlight preserves ANSI colors and strips terminal control sequences', () => {
  const text = '\x1b[31mERROR\x1b[0m plain \x1b[2Kdone\x1b[1;32m ok\x1b[0m';
  const tokens = highlightLog(text);
  assert.equal(tokens.map(token => token.text).join(''), 'ERROR plain done ok');
  assert.ok(hasToken(tokens, 'ERROR', 'dpr-hl-error'));
  assert.ok(hasToken(tokens, ' ok', 'dpr-hl-success dpr-hl-bold'));
  assert.ok(!tokens.some(token => token.text.includes('\x1b')));
});

test('log highlight supports ANSI 256, truecolor and colon-separated SGR colors', () => {
  const indexed = highlightLog('\x1b[31mred\x1b[38;5;46mgreen\x1b[0m');
  assert.equal(indexed.map(token => token.text).join(''), 'redgreen');
  assert.ok(hasToken(indexed, 'red', 'dpr-hl-error'));
  assert.ok(indexed.some(token => token.text === 'green' && token.cls === '' && token.color === 'rgb(0, 255, 0)'));

  const truecolor = highlightLog('\x1b[38;2;1;2;3mA\x1b[38:2::4:5:6mB');
  assert.ok(truecolor.some(token => token.text === 'A' && token.color === 'rgb(1, 2, 3)'));
  assert.ok(truecolor.some(token => token.text === 'B' && token.color === 'rgb(4, 5, 6)'));
});
