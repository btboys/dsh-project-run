'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const root = path.join(__dirname, '..');

test('runtime entry files have valid syntax and locale JSON', () => {
  for (const file of ['client.js', 'index.mjs']) {
    const result = spawnSync(process.execPath, ['--check', path.join(root, file)], {encoding: 'utf8'});
    assert.equal(result.status, 0, `${file}: ${result.stderr || result.stdout}`);
  }
  for (const file of ['locale/zh.json', 'locale/en.json', 'package.json', 'package-lock.json']) {
    assert.doesNotThrow(() => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')), file);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(manifest.private, undefined);
  assert.equal(manifest.license, 'MIT');
  assert.ok(fs.existsSync(path.join(root, 'LICENSE')));
  assert.ok(!/调试/.test(fs.readFileSync(path.join(root, 'client.js'), 'utf8').replace(/\/\/.*$/gm, '')));
});
